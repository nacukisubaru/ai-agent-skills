#!/usr/bin/env python3
"""Inspect font files and optionally print @font-face CSS.

Usage:
    font_meta.py file.woff2 [file2.ttf ...]
    font_meta.py --css file.woff2 [...]

The JSON output is one object per line. The CSS output uses the family name and
OS/2 weight from the font itself, so a downloaded file cannot be silently
applied under a different family/weight.
"""

import json
import sys
from pathlib import Path

from fontTools.ttLib import TTFont


def name_value(font, name_id):
    table = font.get("name")
    if table is None:
        return None

    for record in table.names:
        if record.nameID == name_id:
            try:
                return record.toUnicode().strip()
            except Exception:
                continue

    return None


def inspect(path):
    font = TTFont(str(path), fontNumber=0, lazy=True)
    os2 = font.get("OS/2")
    weight = int(getattr(os2, "usWeightClass", 400)) if os2 else 400
    subfamily = name_value(font, 17) or name_value(font, 2) or ""
    italic = "italic" in subfamily.lower() or "oblique" in subfamily.lower()
    family = name_value(font, 16) or name_value(font, 1) or Path(path).stem

    return {
        "file": str(path),
        "family": family,
        "subfamily": subfamily,
        "weight": weight,
        "style": "italic" if italic else "normal",
        "fullName": name_value(font, 4),
        "postscriptName": name_value(font, 6),
    }


def css_for(meta):
    family = meta["family"].replace('"', '\\"')
    return (
        "@font-face {\n"
        f'    font-family: "{family}";\n'
        f'    font-style: {meta["style"]};\n'
        f'    font-weight: {meta["weight"]};\n'
        "    font-display: swap;\n"
        f'    src: url("{Path(meta["file"]).name}") format("'
        + ("woff2" if meta["file"].lower().endswith(".woff2") else "truetype")
        + '");\n'
        "}"
    )


def main(argv):
    css = False
    args = []

    for arg in argv:
        if arg == "--css":
            css = True
        else:
            args.append(arg)

    if not args:
        print(__doc__, file=sys.stderr)
        return 2

    rows = []
    for arg in args:
        try:
            rows.append(inspect(arg))
        except Exception as error:
            print(f"{arg}: {error}", file=sys.stderr)
            return 1

    if css:
        print("\n\n".join(css_for(row) for row in rows))
    else:
        for row in rows:
            print(json.dumps(row, ensure_ascii=False))

    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
