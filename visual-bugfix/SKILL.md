---
name: visual-bugfix
description: 'Аудит и точечное исправление существующей вёрстки и поведения по фреймам Figma или эталонным скриншотам без переверстки: intake, reference capture с текущего сайта/main/stage/прошлой реализации, visual+behavior findings, Playwright-проверки скроллов/масштабов/hover/анимаций, approval, fix-батчи, parity и regression. Use when the user gives frame links/screenshots or says «как на сайте», «как было», «почини расхождения» on an existing page/branch and asks to find and fix them without rebuilding.'
---

# Visual bugfix по существующей вёрстке и поведению

Скилл про **аудит и точечные правки уже существующего интерфейса**. Это не
переверстка с нуля и не новый мокап. База — текущая ветка/страница; Figma-фрейм,
скриншот или текущий сайт задаёт, где именно расхождение.

Связанные скиллы: `figma-layout` — JSON/PNG из Figma; `layout-from-mockup` —
visual parity и CSS-границы; `ui-testing-playwright` — браузер и behavior-проверки;
`site-style-ui` — если макета нет и нужно работать в стиле сайта.

## Когда использовать

- Есть существующая страница/ветка, которая уже должна соответствовать макету
  или прошлому поведению.
- Пользователь даёт ссылки на фреймы/скриншоты или говорит «как на сайте»,
  «как было», «почини расхождения».
- Нужно **найти** и **починить только их**, не переписывая layout.
- Нужно проверить не только картинку, но и поведение: скролл, пиннинг, scale,
  hover, accordion, слайдеры, модалки.

Не использовать:

- когда вёрстки ещё нет и её надо собрать с нуля — `layout-phases` +
  `layout-from-mockup`;
- когда есть только идея без макета — `site-style-ui`;
- когда расхождение требует новой структуры/редизайна, а не правки.

## Главный принцип

```text
intake → reference capture → audit (visual + behavior) → findings
       → human approval → fix-батчи → verify (visual + behavior + regression)
```

До approval **код не меняется**. Findings — проверяемые факты, а не «кажется».

Если требование говорит «как на текущем сайте» или «как было», **сначала сними
reference** с текущего сайта или с чистой ветки `main`/`stage` до правок. Нельзя
сравнивать новую реализацию с ней же.

## Входы и предусловия

- Ветка/worktree и preview/стенд, которые считаются базой.
- Figma-файл с открытым макетом **или** эталонные скриншоты.
- Для Figma: ссылки с `node-id` и PNG-экспорт нужных секций.
- Reference: URL текущего сайта, либо чистая ветка `main`/`stage`/reference-
  branch, либо прошлая реализация с известным commit SHA.
- Страницы/роуты и состояния: скролл, модалка, таб, слайдер, hover, свайп,
  пустое состояние. Если состояние не задано — его нельзя проверить.
- Ширины из карточки/правил проекта; если не заданы — 390 / 768 / 1366 / 1536.
- Одинаковые данные на стенде и в reference. Динамический контент фиксируется
  отдельно.
- Допуск: что считать расхождением (пиксели, значения, timing).

Если нет preview, Figma-канала, node-id, reference или состояния — это
preflight-блокер или `OPEN_QUESTION`, а не повод угадывать.

## Reference: текущий сайт, main/stage или прошлая реализация

Сначала определи, с чем сравнивать:

| Формулировка требования | Reference |
|---|---|
| «как на текущем сайте», «как сейчас» | live URL текущего сайта/стенда |
| «как было», «как в прошлой реализации» | чистая ветка `main`/`stage`/reference-branch до правок, commit SHA |
| «как в макете» (визуал) | Figma frame / PNG |
| «как в макете» (поведение, если оно не описано) | `OPEN_QUESTION`: уточнить, откуда брать поведение |
| «как в рабочей ветке» | текущая ветка — только для проверки «до/после», не как reference |

Правила:

- Reference-worktree создаётся **detached** от нужного ref; его нельзя править.
- Для live URL зафиксируй URL, дату, viewport и данные; если контент динамический,
  запиши это в `meta.json`.
- Для branch reference используй проектную команду запуска/preview; не запускай
  изменённую рабочую ветку как эталон.
- Reference — это evidence. Сохрани `meta.json`, скриншоты, замеры, trace/video.
- Если reference недоступен (нет доступа, ветка удалена, сайт лежит) — остановись
  и спроси. Не подменяй reference текущей реализацией.

Шаблон: [`templates/reference-capture.md`](templates/reference-capture.md).

## Процедура

### 0. Preflight

Проверь ветку, preview, Figma-канал/плагин, доступность нод, reference и
стабильность данных. Создай `BUGFRAMES.md`:

```text
| # | frame URL / screenshot | node-id | page/route | section | viewport | state | requirement type |
```

`requirement type`: `visual`, `behavior`, `data`, `mixed`.

### 1. Baseline и reference

Сними текущую реализацию и reference:

- скриншоты, DOM/bbox, computed styles, консоль, horizontal scroll;
- для behavior — начальные значения observable;
- для reference — те же замеры на live/main/stage;
- сохрани всё в `source/reference/<capture-id>/` и `pass/artifacts/baseline/`.

Не правь код на этом шаге.

### 2. Mapping

Для каждого фрейма/требования определи:

- секцию страницы;
- DOM-контейнер и селектор;
- повторяющиеся элементы (карточки, пункты, слайды);
- состояние, в котором элемент виден;
- для behavior — триггер и observable.

Если в проекте есть `style-map.json`, `data-*` или стабильные классы — используй
их. Если нет, собери `MAPPING.md` по заголовкам, структуре и скриншотам. Если
селектор неоднозначен — `OPEN_QUESTION`.

### 3. Audit: visual и behavior отдельно

Составь `findings.json`. Каждый finding имеет `kind`:

- `visual` — статичное расхождение (шрифт, цвет, отступ, картинка, порядок);
- `behavior` — требование, которое зависит от действия/времени/состояния;
- `data` — миграция/контент/логотип и т.п.;
- `mixed` — если без декомпозиции не проверить; раздели на несколько findings.

Для visual — expected/actual из Figma/computed styles.
Для behavior — trigger, selector, observables до/после, reference, tolerance.
Схема: [`templates/behavior-finding.json`](templates/behavior-finding.json).

Проверяй:

- типографику, геометрию, изображения, контент, адаптив;
- scroll/pin/scale, hover, accordion, слайдеры, модалки, свайпы;
- console/network errors, horizontal scroll, layout shift;
- при «как на сайте» — сравни с reference, а не с текущей реализацией.

`findings.json` — единственный источник объёма. Ничего «заодно» не чини.

### 4. Approval

Покажи человеку findings отдельными группами: **visual**, **behavior**,
**data**. Для behavior укажи reference, trigger, expected/actual и evidence.
Человек утверждает батч или вычёркивает лишнее. До этого — никаких правок.

### 5. Fix

Правь батчами по 1–3 связанных finding:

- visual и behavior — разными батчами;
- минимальный diff, без редизайна и новых компонентов «на будущее»;
- не меняй глобальные стили без approval;
- после батча обнови `findings.json` и приложи before/after;
- если правка требует новой структуры — остановись и верни в approval как
  «redesign».

### 6. Verify

Visual:

- повторный audit по затронутым секциям;
- computed styles/bbox по Figma JSON;
- visual parity/overlay для затронутых областей.

Behavior:

- Playwright-сценарий по каждому behavior-finding;
- измеримые observable до/после, сравнение с reference в пределах tolerance;
- скриншоты/видео/trace и JSON замеров в `pass/artifacts/behavior/<id>/`;
- visual parity **не закрывает** behavior-finding.

Regression:

- остальные секции и страницы не изменились;
- ширины из входа, консоль, horizontal scroll, ошибки сети.

## Behavior: как проверять Playwright

Используй `ui-testing-playwright`. Для сложных сценариев — отдельный
Playwright-скрипт по шаблону
[`templates/playwright-behavior.mjs`](templates/playwright-behavior.mjs) или
`browser_run_code_unsafe`, если работаешь через MCP.

Общие правила:

1. Зафиксируй viewport, device/touch, URL и стабильность данных.
2. Дождись `document.fonts.ready`, загрузки изображений и завершения
   начальных анимаций; для behavior не отключай анимацию.
3. Сними начальное состояние: bbox, computed styles, `transform`,
   `scrollX/scrollY`, активный индекс, `aria-*`, классы.
4. Выполни триггер: scroll/wheel/hover/click/touch/resize.
5. Сними состояние после, при необходимости — в нескольких точках времени
   (0/250/500 мс) для анимаций.
6. Сравни с reference и expected; tolerance — из finding.
7. Сохрани `measurements.json`, `before.png`, `after.png`, `trace.zip`,
   `video.webm` (если доступно).
8. Любое расхождение — `failed_scenarios` с `kind: "behavior"`,
   `severity: "high"`, `expected`/`actual`, `steps`, `evidence`.

Частые паттерны:

- **Scroll reveal / pin / scale**: скролль шагами, записывай `rect.top`,
  `position`, `transform`/`scale`, `window.scrollY`; проверь диапазон пиннинга
  и рост кадра до ожидаемого; сравни с reference.
- **Hover zoom / hover-кнопки**: `page.hover(selector)`, дождись transition,
  сними `transform`/`background-color`/`opacity`; уведи курсор и проверь
  возврат к исходному состоянию.
- **Accordion**: клик по заголовку; замеряй `height`, `opacity`, `transform`
  в 0/250/500 мс; проверь duration/easing, отсутствие скачков и обрезания;
  закрой и проверь обратный ход.
- **Горизонтальный скролл карточек**: `page.mouse.wheel`/touch; записывай
  `scrollLeft`, активный индекс, `window.scrollY`; проверь, что вертикальный
  скролл приостанавливается на время горизонтального, затем возобновляется;
  проверь обратное направление; на mobile — свайп.
- **Карточки со scale**: клик по счётчику/стрелке или скролл; проверь
  синхронность перемещения и масштаба активной карточки, duration/easing.
- **Пропорциональное масштабирование**: resize viewport; запиши размеры
  контейнера/карточки и отношение; сравни с reference/expected.

Если сценарий нельзя воспроизвести (нет доступа, нет состояния, нет reference)
— `OPEN_QUESTION`/blocker, а не «визуально похоже».

## Границы

- Не строить `mockup/index.html` и не делать mockup-фазы.
- Не переписывать существующий layout «по красоте».
- Не менять общий CSS/шаблон без approval.
- Не чинить расхождения, которых нет в `findings.json`.
- Не закрывать behavior-finding по visual parity.
- Не смешивать сложное поведение с визуальными правками в одном батче.
- Структурное расхождение = редизайн, отдельная задача.

## Definition of done

- Все approved findings закрыты или явно переведены в «не делаем» с причиной.
- Для каждого `behavior` есть reference, сценарий, observables и evidence.
- Затронутые ширины/состояния проверены; behavior не закрыт visual parity.
- Regression других секций/страниц зелёная.
- В отчёте: visual/behavior/data, fixed/remaining, что не проверено, риски.
- Никаких незапланированных изменений в диффе.
