#!/usr/bin/env bash
# Fetch a font from open APIs first, then (only for free fonts) from mirrors.
#
# Self-healing contract:
#   exit 2 + /tmp/failed_mirror.html means a mirror page structure changed.
#   The agent must read the HTML, update the matching *_RE variable below and
#   run the same command again.
#
# Exit codes:
#   0  downloaded and verified
#   1  not found in the selected sources
#   2  SELF_HEAL_REQUIRED (mirror HTML saved)
#   3  refused: commercial font or mirror fallback not allowed
#   4  download/verification error

set -u

SCRIPT_PATH="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
SOURCES_JSON="$SCRIPT_DIR/../sources.json"
META="$SCRIPT_DIR/font_meta.py"
UA='Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36'

# ---------------------------------------------------------------------------
# Mirror patterns. These are the only lines normally changed by self-healing.
# DaFont search results already contain the download URL.
DAFONT_DL_RE='//dl\.dafont\.com/dl/\?f=[A-Za-z0-9_-]+'
# 1001Fonts family page contains /download/<slug>.zip.
F1001_ZIP_RE='/download/[A-Za-z0-9._-]+\.zip'
# 1001Fonts per-style TTF links.
F1001_FONT_RE='https://st\.1001fonts\.net/download/font/[A-Za-z0-9._-]+\.(ttf|otf|woff2)'
# FFont download links; may be behind Cloudflare.
FFONT_DL_RE='https://[^"[:space:]]+\.(zip|ttf|otf|woff2)'
# ---------------------------------------------------------------------------

FAMILY=""
WEIGHTS="400"
STYLE="normal"
DEST="./fonts"
SOURCE="auto"
LICENSE="unknown"
ALLOW_MIRROR=0
DRY_RUN=0
GITHUB_TOKEN="${GITHUB_TOKEN:-}"

usage() {
    cat <<'EOF'
Usage:
  fetch_font.sh --family "Manrope" [--weights 400,500] [--style normal]
                [--dest ./fonts] [--source auto|google|fontsource|github|dafont|1001fonts|ffont]
                [--license open|commercial|unknown] [--allow-mirror] [--dry-run]

API order (auto): Google Fonts -> Fontsource -> GitHub.
Mirror order (auto, only with --allow-mirror): DaFont -> 1001Fonts -> FFont.

Commercial families are always refused without licensed local files.
EOF
}

log() { printf '%s\n' "$*" >&2; }
fail() { log "ERROR: $*"; exit 4; }

while [ $# -gt 0 ]; do
    case "$1" in
        --family) FAMILY="${2:-}"; shift 2 ;;
        --weights) WEIGHTS="${2:-}"; shift 2 ;;
        --style) STYLE="${2:-}"; shift 2 ;;
        --dest) DEST="${2:-}"; shift 2 ;;
        --source) SOURCE="${2:-}"; shift 2 ;;
        --license) LICENSE="${2:-}"; shift 2 ;;
        --allow-mirror) ALLOW_MIRROR=1; shift ;;
        --dry-run) DRY_RUN=1; shift ;;
        -h|--help) usage; exit 0 ;;
        *) fail "unknown argument: $1" ;;
    esac
done

[ -n "$FAMILY" ] || { usage; exit 1; }

if [ "$LICENSE" = "commercial" ]; then
    log "Commercial family '$FAMILY': mirrors are not allowed."
    log "Provide licensed font files and install them with font_meta.py."
    exit 3
fi

is_commercial_family() {
    local family="$1"

    if [ ! -f "$SOURCES_JSON" ]; then
        case "$family" in
            "TT Wellingtons"|"TT Interphases"*|"RoadRadio") return 0 ;;
            *) return 1 ;;
        esac
    fi

    python3 - "$SOURCES_JSON" "$family" <<'PY'
import json
import sys

path, family = sys.argv[1], sys.argv[2]
try:
    data = json.load(open(path, encoding="utf-8"))
except Exception:
    sys.exit(2)

for item in data.get("policy", {}).get("commercialFamilies", []):
    if family == item or (item.endswith("*") and family.startswith(item[:-1])):
        sys.exit(0)

sys.exit(1)
PY
}

COMMERCIAL_STATUS=$?

if [ "$COMMERCIAL_STATUS" -eq 0 ]; then
    log "Commercial family '$FAMILY': automatic download is not allowed."
    log "Use the licensed font files from the Figma/design package."
    exit 3
fi

if [ "$COMMERCIAL_STATUS" -eq 2 ]; then
    fail "cannot read $SOURCES_JSON"
fi

SLUG="$(printf '%s' "$FAMILY" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9]+/-/g; s/^-+//; s/-+$//')"
[ -n "$SLUG" ] || SLUG="font"
mkdir -p "$DEST"
MANIFEST="$DEST/fonts-manifest.tsv"
: > "$MANIFEST.tmp"

urlencode() {
    python3 -c 'import sys, urllib.parse; print(urllib.parse.quote(sys.argv[1]))' "$1"
}

weights_list() {
    printf '%s' "$WEIGHTS" | tr ',' '\n' | sed '/^[[:space:]]*$/d'
}

record() {
    local file="$1" weight="$2" style="$3" source="$4"
    printf '%s\t%s\t%s\t%s\t%s\n' "$FAMILY" "$weight" "$style" "$source" "$file" >> "$MANIFEST.tmp"
}

verify_font() {
    local file="$1"
    [ -f "$file" ] || return 1
    if python3 "$META" "$file" >/dev/null 2>&1; then
        return 0
    fi
    log "WARN: not a readable font: $file"
    return 1
}

self_heal() {
    local site="$1" html="$2"
    printf '%s' "$html" > /tmp/failed_mirror.html
    log "[SELF_HEAL_REQUIRED] Structure of $site changed. Raw HTML saved to /tmp/failed_mirror.html. Read it, update the regex in $SCRIPT_PATH, and re-run."
    exit 2
}

download() {
    local url="$1" out="$2"
    if [ "$DRY_RUN" -eq 1 ]; then
        log "DRY: curl $url -> $out"
        return 0
    fi
    curl -fsSL -A "$UA" --retry 2 --max-time 60 "$url" -o "$out"
}

fetch_css() {
    local url="$1" out="$2"
    if [ "$DRY_RUN" -eq 1 ]; then
        log "DRY: curl $url -> $out"
        return 0
    fi
    curl -fsSL -A "$UA" --retry 2 --max-time 60 "$url" -o "$out"
}

# ---------------------------------------------------------------------------
# Google Fonts CSS2 API.
# ---------------------------------------------------------------------------
fetch_google() {
    local weight_csv="" first=1
    while IFS= read -r weight; do
        [ -n "$weight" ] || continue
        if [ "$first" -eq 0 ]; then weight_csv="$weight_csv;"; fi
        weight_csv="${weight_csv}${weight}"
        first=0
    done <<EOF
$(weights_list)
EOF

    [ -n "$weight_csv" ] || weight_csv="400"

    local family_q
    family_q="$(urlencode "$FAMILY")"
    local css_url="https://fonts.googleapis.com/css2?family=${family_q}:wght@${weight_csv}&display=swap"
    local css_file="$DEST/$SLUG-google.css"
    local tmp_css
    tmp_css="$(mktemp)"

    log "Google Fonts: $css_url"
    if ! fetch_css "$css_url" "$tmp_css"; then
        rm -f "$tmp_css"
        return 1
    fi

    if ! grep -q '@font-face' "$tmp_css"; then
        rm -f "$tmp_css"
        return 1
    fi

    if [ "$DRY_RUN" -eq 1 ]; then
        rm -f "$tmp_css"
        return 0
    fi

    if ! python3 - "$tmp_css" "$DEST" "$SLUG" <<'PY'
import re
import sys
import urllib.request
from pathlib import Path

css_path, dest, slug = sys.argv[1], Path(sys.argv[2]), sys.argv[3]
css = Path(css_path).read_text(encoding="utf-8")
blocks = re.findall(r"@font-face\s*\{(.*?)\}", css, flags=re.S)
out = []
ua = "Mozilla/5.0"

for index, block in enumerate(blocks):
    url_match = re.search(r"url\((https://[^)]+)\)", block)
    if not url_match:
        continue

    weight_match = re.search(r"font-weight:\s*([^;]+);", block)
    style_match = re.search(r"font-style:\s*([^;]+);", block)
    weight = (weight_match.group(1).strip() if weight_match else "400").replace(" ", "-")
    style = style_match.group(1).strip() if style_match else "normal"
    name = f"{slug}-google-{weight}-{style}-{index}.woff2"
    target = dest / name

    request = urllib.request.Request(url_match.group(1), headers={"User-Agent": ua})
    with urllib.request.urlopen(request, timeout=60) as response:
        target.write_bytes(response.read())

    changed = block.replace(url_match.group(1), name).strip()
    out.append("@font-face {\n" + changed + "\n}")

if not out:
    raise SystemExit(1)

(dest / f"{slug}-google.css").write_text("\n\n".join(out) + "\n", encoding="utf-8")
PY
    then
        rm -f "$tmp_css"
        return 1
    fi

    rm -f "$tmp_css"
    local font
    for font in "$DEST/$SLUG"-google-*.woff2; do
        [ -f "$font" ] || continue
        verify_font "$font" || continue
        record "$font" "css" "$STYLE" "google"
    done
    return 0
}

# ---------------------------------------------------------------------------
# Fontsource API + jsDelivr CDN.
# ---------------------------------------------------------------------------
fetch_fontsource() {
    local api="https://api.fontsource.org/v1/fonts/$SLUG"
    local json
    json="$(mktemp)"
    log "Fontsource: $api"
    if ! fetch_css "$api" "$json"; then
        rm -f "$json"
        return 1
    fi

    if [ "$DRY_RUN" -eq 1 ]; then
        rm -f "$json"
        return 0
    fi

    if ! python3 - "$json" "$DEST" "$SLUG" "$WEIGHTS" "$STYLE" <<'PY'
import json
import sys
import urllib.request
from pathlib import Path

meta_path, dest, slug, weights_raw, style = sys.argv[1], Path(sys.argv[2]), sys.argv[3], sys.argv[4], sys.argv[5]
meta = json.loads(Path(meta_path).read_text(encoding="utf-8"))
weights = {int(value) for value in weights_raw.split(",") if value.strip().isdigit()}
if not weights:
    weights = {400}

subsets = ["cyrillic-ext", "cyrillic", "latin"]
out = []
ua = "Mozilla/5.0"

for weight in meta.get("weights", []):
    if int(weight) not in weights and weights:
        continue
    for subset in subsets:
        if subset not in meta.get("subsets", []):
            continue
        url = f"https://cdn.jsdelivr.net/fontsource/fonts/{slug}@latest/{subset}-{weight}-{style}.woff2"
        name = f"{slug}-fontsource-{subset}-{weight}-{style}.woff2"
        target = dest / name
        try:
            request = urllib.request.Request(url, headers={"User-Agent": ua})
            with urllib.request.urlopen(request, timeout=60) as response:
                target.write_bytes(response.read())
        except Exception:
            continue

        unicode_range = (meta.get("unicodeRange") or {}).get(subset)
        block = f'@font-face {{\n    font-family: "{meta["family"]}";\n    font-style: {style};\n    font-weight: {weight};\n    font-display: swap;\n    src: url("{name}") format("woff2");'
        if unicode_range:
            block += f"\n    unicode-range: {unicode_range};"
        block += "\n}"
        out.append(block)

if not out:
    raise SystemExit(1)

(dest / f"{slug}-fontsource.css").write_text("\n\n".join(out) + "\n", encoding="utf-8")
print("\n".join(str(dest / f"{slug}-fontsource-{subset}-{weight}-{style}.woff2") for weight in weights for subset in subsets))
PY
    then
        rm -f "$json"
        return 1
    fi

    rm -f "$json"
    local font
    for font in "$DEST/$SLUG"-fontsource-*.woff2; do
        [ -f "$font" ] || continue
        verify_font "$font" || continue
        record "$font" "css" "$STYLE" "fontsource"
    done
    return 0
}

# ---------------------------------------------------------------------------
# GitHub: repository search, then look for font files in the default tree.
# ---------------------------------------------------------------------------
fetch_github() {
    local auth=()
    [ -n "$GITHUB_TOKEN" ] && auth=(-H "Authorization: Bearer $GITHUB_TOKEN")
    local query
    query="$(urlencode "$FAMILY font")"
    local search
    search="$(mktemp)"
    log "GitHub API: search $FAMILY"
    if ! curl -fsSL -A "$UA" --max-time 60 "${auth[@]}" \
        "https://api.github.com/search/repositories?q=${query}&per_page=5" -o "$search"; then
        rm -f "$search"
        return 1
    fi

    local repo
    repo="$(grep -oE '"full_name"[[:space:]]*:[[:space:]]*"[^"]+"' "$search" | head -1 | sed -E 's/.*"([^"]+)"$/\1/')"
    rm -f "$search"

    [ -n "$repo" ] || return 1
    log "GitHub repository: $repo"

    local tree
    tree="$(mktemp)"
    if ! curl -fsSL -A "$UA" --max-time 60 "${auth[@]}" \
        "https://api.github.com/repos/$repo/git/trees/HEAD?recursive=1" -o "$tree"; then
        rm -f "$tree"
        return 1
    fi

    if [ "$DRY_RUN" -eq 1 ]; then
        rm -f "$tree"
        return 0
    fi

    local candidates
    candidates="$(python3 - "$tree" "$repo" "$SLUG" "$WEIGHTS" <<'PY'
import json
import sys
import urllib.parse

tree_path, repo, slug, weights_raw = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
weights = {value.strip() for value in weights_raw.split(",") if value.strip()}
weight_tokens = {
    "100": ("thin", "100"),
    "200": ("extralight", "extra-light", "200"),
    "300": ("light", "300"),
    "400": ("regular", "book", "400"),
    "500": ("medium", "500"),
    "600": ("semibold", "semi-bold", "demibold", "demi-bold", "600"),
    "700": ("bold", "700"),
    "800": ("extrabold", "extra-bold", "800"),
    "900": ("black", "900"),
}
tokens = []
for weight in weights:
    tokens.extend(weight_tokens.get(weight, ()))

try:
    data = json.load(open(tree_path, encoding="utf-8"))
except Exception:
    sys.exit(0)

files = []
for item in data.get("tree", []):
    path = item.get("path", "")
    lower = path.lower()
    if item.get("type") != "blob" or not lower.endswith((".woff2", ".ttf", ".otf")):
        continue
    if slug not in lower and "font" not in lower:
        continue

    score = 0
    if lower.endswith(".woff2"):
        score += 10
    if any(token in lower for token in tokens):
        score += 20
    if "legacy" in lower:
        score -= 5
    files.append((score, path))

files.sort(key=lambda item: (-item[0], len(item[1]), item[1]))

for _, path in files[:20]:
    encoded = "/".join(urllib.parse.quote(part) for part in path.split("/"))
    print(f"https://raw.githubusercontent.com/{repo}/HEAD/{encoded}\t{path}")
PY
)"

    local path url
    while IFS=$'\t' read -r url path; do
        [ -n "$url" ] || continue
        local base
        base="$(basename "$path")"
        local target="$DEST/$SLUG-github-$base"
        log "GitHub raw: $url"
        if download "$url" "$target" && verify_font "$target"; then
            record "$target" "file" "$STYLE" "github"
            rm -f "$tree"
            return 0
        fi
        rm -f "$target"
    done <<EOF
$candidates
EOF

    rm -f "$tree"
    return 1
}

# ---------------------------------------------------------------------------
# Mirrors: only reached with --allow-mirror and only for non-commercial fonts.
# ---------------------------------------------------------------------------
extract_archive() {
    local archive="$1" source="$2"
    local tmp
    tmp="$(mktemp -d)"

    if ! unzip -o -q "$archive" -d "$tmp"; then
        rm -rf "$tmp"
        return 1
    fi

    local found=0 font
    while IFS= read -r -d '' font; do
        local base
        base="$(basename "$font")"
        local target="$DEST/$SLUG-$source-$base"
        cp "$font" "$target"
        if verify_font "$target"; then
            record "$target" "file" "$STYLE" "$source"
            found=1
        else
            rm -f "$target"
        fi
    done < <(find "$tmp" -type f \( -iname '*.ttf' -o -iname '*.otf' -o -iname '*.woff2' \) -print0)

    rm -rf "$tmp"
    [ "$found" -eq 1 ]
}

fetch_zip_or_font() {
    local url="$1" source="$2"
    local out="$DEST/$SLUG-$source.download"
    log "$source: $url"
    if ! download "$url" "$out"; then
        return 1
    fi

    if file "$out" | grep -qiE 'zip archive|compressed data'; then
        extract_archive "$out" "$source"
        local result=$?
        rm -f "$out"
        return $result
    fi

    local base
    base="$(basename "$url" | sed 's/[?#].*$//')"
    local target="$DEST/$SLUG-$source-$base"
    mv "$out" "$target"
    if verify_font "$target"; then
        record "$target" "file" "$STYLE" "$source"
        return 0
    fi
    rm -f "$target"
    return 1
}

fetch_dafont() {
    local url="https://www.dafont.com/search.php?q=$(urlencode "$FAMILY")"
    local html
    html="$(mktemp)"
    log "DaFont: $url"
    if ! curl -fsSL -A "$UA" --max-time 60 "$url" -o "$html"; then
        rm -f "$html"
        return 1
    fi

    local body
    body="$(cat "$html")"
    local dl
    dl="$(printf '%s' "$body" | grep -oE "$DAFONT_DL_RE" | head -1)"
    rm -f "$html"

    if [ -z "$dl" ]; then
        self_heal "DaFont" "$body"
    fi

    case "$dl" in
        //*) dl="https:$dl" ;;
    esac

    fetch_zip_or_font "$dl" "dafont"
}

fetch_1001fonts() {
    local family_url="https://www.1001fonts.com/$SLUG-font.html"
    local html
    html="$(mktemp)"
    log "1001Fonts: $family_url"
    if ! curl -fsSL -A "$UA" --max-time 60 "$family_url" -o "$html"; then
        rm -f "$html"
        return 1
    fi

    local body
    body="$(cat "$html")"
    local zip_path
    zip_path="$(printf '%s' "$body" | grep -oE "$F1001_ZIP_RE" | head -1)"

    if [ -n "$zip_path" ]; then
        rm -f "$html"
        fetch_zip_or_font "https://www.1001fonts.com$zip_path" "1001fonts"
        return $?
    fi

    local font_url
    font_url="$(printf '%s' "$body" | grep -oE "$F1001_FONT_RE" | head -1)"
    rm -f "$html"

    if [ -z "$font_url" ]; then
        self_heal "1001Fonts" "$body"
    fi

    fetch_zip_or_font "$font_url" "1001fonts"
}

fetch_ffont() {
    local url="https://www.ffonts.net/search/?q=$(urlencode "$FAMILY")"
    local html
    html="$(mktemp)"
    log "FFont: $url"
    local code
    code="$(curl -sSL -A "$UA" --max-time 60 "$url" -o "$html" -w '%{http_code}' || echo 000)"

    if [ "$code" = "403" ] || grep -qi 'Just a moment' "$html"; then
        rm -f "$html"
        log "FFont blocked by Cloudflare ($code); skipping mirror."
        return 1
    fi

    if [ "$code" != "200" ]; then
        rm -f "$html"
        return 1
    fi

    local body
    body="$(cat "$html")"
    local dl
    dl="$(printf '%s' "$body" | grep -oE "$FFONT_DL_RE" | head -1)"
    rm -f "$html"

    if [ -z "$dl" ]; then
        self_heal "FFont" "$body"
    fi

    fetch_zip_or_font "$dl" "ffont"
}

run_api() {
    case "$1" in
        google) fetch_google ;;
        fontsource) fetch_fontsource ;;
        github) fetch_github ;;
    esac
}

run_mirror() {
    case "$1" in
        dafont) fetch_dafont ;;
        1001fonts) fetch_1001fonts ;;
        ffont) fetch_ffont ;;
    esac
}

if [ "$SOURCE" = "auto" ]; then
    for source in google fontsource github; do
        if run_api "$source"; then
            mv "$MANIFEST.tmp" "$MANIFEST"
            log "OK: $FAMILY downloaded from $source"
            exit 0
        fi
    done

    if [ "$ALLOW_MIRROR" -ne 1 ]; then
        log "Not found in open APIs. Mirror fallback is disabled; pass --allow-mirror only for fonts licensed for free download."
        rm -f "$MANIFEST.tmp"
        exit 3
    fi

    for source in dafont 1001fonts ffont; do
        if run_mirror "$source"; then
            mv "$MANIFEST.tmp" "$MANIFEST"
            log "OK: $FAMILY downloaded from mirror $source"
            exit 0
        fi
    done

    rm -f "$MANIFEST.tmp"
    log "Not found."
    exit 1
fi

case "$SOURCE" in
    google|fontsource|github)
        if run_api "$SOURCE"; then
            mv "$MANIFEST.tmp" "$MANIFEST"
            log "OK: $FAMILY downloaded from $SOURCE"
            exit 0
        fi
        ;;
    dafont|1001fonts|ffont)
        if [ "$ALLOW_MIRROR" -ne 1 ]; then
            log "Mirror source '$SOURCE' requires --allow-mirror and a free-font license."
            rm -f "$MANIFEST.tmp"
            exit 3
        fi
        if run_mirror "$SOURCE"; then
            mv "$MANIFEST.tmp" "$MANIFEST"
            log "OK: $FAMILY downloaded from $SOURCE"
            exit 0
        fi
        ;;
    *)
        rm -f "$MANIFEST.tmp"
        fail "unknown source: $SOURCE"
        ;;
esac

rm -f "$MANIFEST.tmp"
log "Not found."
exit 1
