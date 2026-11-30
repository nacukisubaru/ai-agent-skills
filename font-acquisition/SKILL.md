---
name: font-acquisition
description: 'Поиск и установка шрифтов из Figma: Google Fonts, Fontsource и GitHub API, затем зеркала DaFont / 1001Fonts / FFont с self-heal; проверка лицензии, метрик и генерация @font-face. Use when a Figma layout uses a font missing in the project, when text is wider/narrower than Figma, when font-weight or line breaks do not match, or when a downloaded font must be verified and applied.'
---

# Получение шрифтов из Figma

Скилл про **поиск, скачивание, проверку и подключение** шрифтов. Вёрстка и
parity — в `layout-from-mockup`.

## Два списка источников

Файл `sources.json` рядом со скиллом. Порядок жёсткий: сначала API, потом
зеркала.

### 1. API

| Источник | Что даёт | Ограничение |
|---|---|---|
| **Google Fonts CSS2** | CSS с `@font-face` и woff2-ссылки | только шрифты Google Fonts |
| **Fontsource API** | метаданные, веса, subset-ы, unicode-range, woff2 | только каталог Fontsource |
| **GitHub API** | поиск репозиториев и файлов `.woff2/.ttf/.otf` | rate limit 60/ч без токена; `GITHUB_TOKEN` поднимает |

### 2. Зеркала

| Источник | Паттерн | Примечание |
|---|---|---|
| **DaFont** | в поиске есть `//dl.dafont.com/dl/?f=<slug>` | скачивается zip |
| **1001Fonts** | `https://www.1001fonts.com/<slug>-font.html`, ссылка `/download/<slug>.zip` | zip или отдельные TTF |
| **FFont** | поиск `https://www.ffonts.net/search/?q=<family>` | часто Cloudflare 403 — пропускать, не зацикливаться |

## Жёсткие правила

- **API всегда первый.** Зеркала — только если API не нашли шрифт.
- **Зеркала только для свободных шрифтов**, у которых лицензия разрешает
  скачивание. DaFont/1001Fonts/FFont — не источник коммерческих лицензий.
- **Коммерческие шрифты запрещены к автоскачиванию:** `TT Wellingtons`,
  `TT Interphases`, `TT Interphases Pro Trl`, `RoadRadio`. Для них нужны
  лицензионные файлы от дизайнера/из пакета Figma. Скрипт вернёт код `3`.
- Не стучаться на случайные сайты и не качать «кряки»/архивы с паролями.
- Скачанный файл проверить по name table: семейство, вес, стиль должны совпасть
  с Figma, иначе это другой шрифт.
- Не коммитить шрифт, если лицензия не позволяет распространение.

## Команда

```bash
~/projects/skills/font-acquisition/scripts/fetch_font.sh \
  --family "Manrope" \
  --weights 400,500 \
  --style normal \
  --dest ./local/templates/main/spa/fonts \
  --license open
```

Режимы:

```text
--source auto        Google → Fontsource → GitHub → (зеркала только с --allow-mirror)
--source google
--source fontsource
--source github
--source dafont
--source 1001fonts
--source ffont
--allow-mirror       разрешить зеркала; только для свободных шрифтов
--dry-run            показать URL, ничего не скачивать
```

Скрипт создаёт:

```text
<dest>/
  <slug>-google.css        # готовый @font-face для Google
  <slug>-fontsource.css    # готовый @font-face для Fontsource
  <slug>-*.woff2|ttf|otf
  fonts-manifest.tsv       # family, weight, style, source, file
```

## Self-heal для зеркал

Если структура страницы изменилась и регулярка не нашла ссылку, скрипт **не
делает вид, что всё хорошо**, а сохраняет HTML и выходит с кодом `2`:

```text
[SELF_HEAL_REQUIRED] Structure of DaFont changed.
Raw HTML saved to /tmp/failed_mirror.html.
Read it, update the regex in /path/to/fetch_font.sh, and re-run.
```

Правило для агента:

> Если `fetch_font.sh` вернул код выхода `2` (`SELF_HEAL_REQUIRED`), прочитай
> `/tmp/failed_mirror.html`, найди актуальный паттерн ссылки на скачивание
> архива, обнови соответствующее регулярное выражение в самом
> `fetch_font.sh` и перезапусти команду.

Регулярки для правки лежат в начале `fetch_font.sh` в одном блоке:
`DAFONT_DL_RE`, `F1001_ZIP_RE`, `F1001_FONT_RE`, `FFONT_DL_RE`.

Если сайт отдаёт Cloudflare/403, это **не** self-heal: скрипт пишет
`blocked by Cloudflare` и идёт дальше. Не пытаться обходить защиту.

## Проверка скачанного файла

```bash
python3 scripts/font_meta.py file.woff2
python3 scripts/font_meta.py --css file.woff2
```

Вывод: `family`, `subfamily`, `weight`, `style`, `fullName`, `postscriptName`.
Сверить с Figma:

- `family` совпадает с `style.fontFamily`;
- `weight` совпадает с `style.fontWeight` (500, 400, 100);
- `style` — normal/italic;
- файл читается `fontTools`.

Если имя совпало, но ширина текста отличается, это **другой релиз шрифта**.
Проверка метрик:

```js
const c = document.createElement('canvas').getContext('2d');
c.font = '500 26.9868px "TT Wellingtons"';
c.measureText('Апарт-отель «Бревис»').actualBoundingBoxRight;
```

Сравнить с `absoluteBoundingBox.width` текстовой ноды Figma. Расхождение
больше 2–3 % — шрифт не тот, даже если имя совпало. Не подгонять `font-size`
и `font-weight` на глаз.

## Применение в проекте

1. Скачать в папку шрифтов проекта, например
   `order.zavidovo-aquaspa.com/local/templates/main/spa/fonts/`.
2. Сгенерировать `@font-face`:

```bash
python3 scripts/font_meta.py --css \
  local/templates/main/spa/fonts/*.woff2 \
  >> local/templates/main/spa/tokens.css
```

3. Для Google/Fontsource использовать готовый `<slug>-google.css` или
   `<slug>-fontsource.css` — там уже есть `unicode-range`.
4. Подключить CSS в `tokens.css`/`fonts.css`, не в глобальный `static/dist`.
5. Прогнать parity:

```bash
node .opencode/tests/figma-parity/check.mjs
```

`fontMetrics` в parity-гейте должен быть `OK`. Если `WARN` — файл не совпадает
с Figma; вернуться к поиску точного файла.

## Что делать, если не нашли

1. API не нашли → зеркала (только free).
2. Зеркала не нашли/Cloudflare → не выдумывать шрифт.
3. Коммерческий шрифт → запросить лицензионные файлы у человека.
4. Нет файлов, но нужна пиксельная точность → экспорт критичных текстов в SVG
   (текст станет нередактируемым) или зафиксировать отклонение в `decisions.md`.

## Связанные скиллы

- `figma-layout` — получить список шрифтов и точные стили из Figma.
- `layout-from-mockup` — вёрстка и parity-гейт.
- `skill-maintenance` — правка и синхронизация скиллов.
