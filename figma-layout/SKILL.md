---
name: figma-layout
description: 'Чтение макета Figma через локальный MCP (Figma Desktop + скрытый плагин + WebSocket): JSON нод, точные стили, геометрия, экспорт PNG. Use when the user shares a Figma link and asks to implement, compare or align a layout, or when exact font, spacing, layout and colour values are needed.'
---

# Figma layout через MCP

Источник истины — JSON ноды из **запущенного Figma Desktop**. REST API, токены
и `429 Rate limit` больше не используются.

## Схема

```
OpenCode
  ↕ MCP (stdio)
figma MCP server (~/.local/bin/figma-mcp)
  ↕ WebSocket ws://localhost:3055, канал opencode
плагин Cursor MCP Plugin внутри Figma Desktop
  ↕ figma.* API
открытый файл макета в памяти Figma
```

Figma Desktop должна быть **открыта** с нужным файлом. Приложение можно свернуть,
закрывать нельзя. Окно плагина скрыто, это нормально.

## Проверка перед работой

1. Брокер и плагин:

```bash
curl -s http://127.0.0.1:3055/status
```

Ожидается `{"ok":true,"channels":{"opencode":N}}`, где `N` ≥ 2: один клиент —
MCP-сервер, остальные — Figma-плагин и другие сессии.

2. Документ:

```text
get_document_info
```

Вернутся имя страницы, список фреймов и `currentPage`. Если инструментов `figma`
нет в сессии:

```bash
opencode mcp list      # показать статус
opencode reload        # перезагрузить конфиг и поднять MCP заново
```

`opencode reload` — штатное восстановление. **Не убивать MCP-процессы вручную**:
OpenCode не перезапускает их сам, и в интерфейсе появляется
`MCP server process exited`. Если после reload статус всё ещё `failed`, проверить
`~/.local/share/opencode/log/opencode.log` и только потом перезапускать OpenCode.

Если плагин не в канале — запустить `Plugins → Development → Cursor MCP Plugin`
в Figma. Канал `opencode` подставляется автоматически; `join_channel` нужен только
если сервер переподключился и канал потерян.

## Вход: ссылка Figma

```
https://www.figma.com/design/{FILE_KEY}/...?node-id={A}-{B}&...
```

- `NODE_ID` — из `node-id`, дефис заменить на двоеточие: `222-7218` → `222:7218`.
- `FILE_KEY` нужен только чтобы убедиться, что в Figma открыт тот же файл.
  MCP читает активный файл, а не файл по ключу.

## Инструменты

| Инструмент | Когда |
|---|---|
| `get_document_info` | проверить файл, страницу, верхнеуровневые фреймы |
| `get_selection` | пользователь уже выделил нужный слой |
| `read_my_design` | JSON всех выделенных нод |
| `get_node_info` | **основной**: JSON одной ноды со всеми детьми |
| `get_nodes_info` | пачка нод, если нужны несколько секций сразу |
| `scan_text_nodes` | все тексты секции: содержимое, шрифт, размер |
| `get_styles` | локальные цветовые и текстовые стили файла |
| `export_node_as_image` | PNG-рендер ноды для визуальной сверки |
| `set_focus` | показать ноду в Figma, если нужно уточнить у человека |

`get_node_info` возвращает `JSON_REST_V1` без лишних обёрток. Для больших
фреймов заказывать не всю страницу, а конкретную секцию: полный фрейм может
быть больше мегабайта.

### Что есть в JSON

- `id`, `name`, `type`, `visible`, `opacity`;
- `absoluteBoundingBox` — `x`, `y`, `width`, `height` в координатах страницы;
- `layoutMode`, `layoutWrap`, `paddingTop/Right/Bottom/Left`, `itemSpacing`,
  `counterAxisSpacing`, `primaryAxisAlignItems`, `counterAxisAlignItems`,
  `layoutSizingHorizontal/Vertical`;
- `constraints` — поведение при ресайзе;
- `fills`, `strokes`, `effects`, `cornerRadius`, `rectangleCornerRadii`;
- `characters` — текст;
- `style` — `fontFamily`, `fontStyle`, `fontWeight`, `fontSize`,
  `lineHeightPx`, `letterSpacing`, `textAlignHorizontal`;
- `live` — свойства, которых нет в REST-экспорте: `fontName`, `fontSize`,
  `lineHeight`, `lineHeightPx`, `letterSpacing`, `letterSpacingPx`,
  `textAlignVertical`, `textCase`, `textDecoration`, `textAutoResize`,
  `paragraphIndent`, `paragraphSpacing`;
- `children` — вложенные ноды, включая `VECTOR`.

Если поля нет — у ноды нет этого свойства, а не «MCP не умеет». Не додумывать
значение, а проверить родителя или соседнюю ноду.

### Шрифты: что MCP не отдаёт

MCP отдаёт **имя семейства, стиль, вес, размер, line-height и letter-spacing**,
но не отдаёт бинарный файл шрифта. Браузер использует шрифт проекта. Если версия
файла отличается от Figma, текст той же строкой будет шире/уже и может
переноситься иначе, хотя computed styles совпадают.

Проверка перед вёрсткой карточек:

```js
// в браузере
const c = document.createElement('canvas').getContext('2d');
c.font = '500 26.9868px "TT Wellingtons"';
c.measureText('Апарт-отель «Бревис»').actualBoundingBoxRight; // сравнить с bbox Figma
```

Если ширина расходится больше чем на 2–3 %, это не CSS и не «недополучили JSON»,
а другой файл шрифта. Варианты: получить точный файл из Figma, использовать
экспорт текста в SVG для критичных заголовков или явно зафиксировать отклонение.
Подгонять `font-weight`/`font-size` на глаз нельзя.

Если точного файла нет, но нужно визуальное совпадение, допустима
**компенсация** по скиллу `layout-from-mockup`: изменить вес/курсив/tracking,
записать исходное и применённое значения в `decisions.md`, проверить
скриншотом и parity-гейтом. Это fallback, а не «точное значение из Figma».

## Как переносить значения в CSS

- `layoutMode: HORIZONTAL` → `display:flex; flex-direction:row`;
  `VERTICAL` → `column`.
- `itemSpacing` → `gap`.
- `paddingTop/Right/Bottom/Left` → `padding`.
- `primaryAxisAlignItems`: `MIN` → `flex-start`, `CENTER` → `center`,
  `MAX` → `flex-end`, `SPACE_BETWEEN` → `space-between`.
- `counterAxisAlignItems` → `align-items`.
- `layoutSizingHorizontal: HUG` → ширина по контенту; `FILL` → растянуть;
  `FIXED` → ширина из `absoluteBoundingBox`.
- `style.fontSize`, `style.fontWeight`, `style.lineHeightPx`,
  `style.letterSpacing` — переносить как есть, в px.
- `fills[].color` уже в hex. Градиенты — `gradientStops`.
- `effects` — тени и blur; переносить в `box-shadow`/`filter`.
- `constraints` — только для адаптива; на фиксированной ширине не нужны.

Округлять значения «на глаз» нельзя. Если в макете `13.4934px`, в CSS ставится
`13.4934px` или переменная с этим значением, а не «14px, потому что так проще».

## Сохранение данных задачи

```text
.opencode/tasks/<slug>/source/figma/
  <node-id>.json      # сырой get_node_info
  styles.json         # get_styles
  <section>.png       # export_node_as_image, scale 1–2
```

- JSON — эталон для parity-теста, PNG — только для глаз.
- Не хранить дампы вне папки задачи и не коммитить гигабайты.
- Токенов больше нет: не искать `FIGMA_TOKEN`, не просить его и не писать в
  `.env.local`.

## Экспорт PNG

`export_node_as_image` возвращает JSON с base64 в `content[0].data`. Сохранить и
декодировать:

```bash
# ответ инструмента положить в /tmp/node-export.json
python3 - <<'PY'
import base64, json
data = json.load(open('/tmp/node-export.json'))
open('render.png', 'wb').write(base64.b64decode(data['content'][0]['data']))
PY
```

Для секций хватает `scale: 1`; для сравнения мелкой типографики — `scale: 2`.
SVG сейчас возвращает PNG, поэтому иконки разбирать по JSON (`VECTOR`) или
экспортировать в PNG с увеличением.

## Если данных не хватает

Остановиться и написать, чего именно не хватает:

- нода не найдена — проверить ID и что открыт тот файл;
- плагин не отвечает — проверить `/status`, перезапустить плагин;
- инструмент `figma` пропал — перезапустить OpenCode;
- нужен ассет, которого нет в JSON — экспортировать ноду PNG или запросить
  исходник у человека.

Не заменять отсутствующие данные старым сайтом, скриншотом «на глаз» или
значениями из другого макета.

## Реализация

Этот скилл только извлекает макет. Вёрстка и внедрение — по
`layout-from-mockup`: слепок из значений, полная замена поверхности, parity по
computed styles.

## Проверка

- Сверить computed styles в браузере с JSON: шрифт, размер, вес, line-height,
  letter-spacing, цвет, padding, gap, radius.
- Проверить 390 / 768 / 1366 / 1536.
- Скриншоты — в `.opencode/playwright-mcp/`.
- Расхождение исправлять в коде, а не подгонять JSON или слепок.
