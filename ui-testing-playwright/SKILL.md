---
name: ui-testing-playwright
description: 'Browser verification with playwright-mcp: authorized session via the bitrix-login skill, UI checks, screenshots and artifacts. Credentials are never hardcoded: they come from .opencode/project-config.md and .env.local, otherwise ask the user. Use when changes touch templates, components, JavaScript, CSS, forms, modals, or when the user asks to check the interface in a browser.'
---

# UI testing with Playwright

## When to use

- Изменены шаблоны, компоненты, JS, CSS, формы, модалки.
- Нужно убедиться, что данные реально отображаются.
- Пользователь просит проверить в браузере.

## Инструменты

- Только `playwright-mcp`. Другие браузерные инструменты не использовать.
- Артефакты и логи — строго в `<project_root>/.opencode/playwright-mcp`.
- Папку `.playwright-mcp` в корне не создавать.

## Доступы и вход

В скилле доступов нет — он общий для всех проектов:

1. `.opencode/project-config.md` — какие переменные нужны, адрес стенда,
   ожидаемый id пользователя.
2. `.opencode/.env.local` — значения этих переменных.
3. Нужной переменной нет → **спросить у пользователя**, ответ дописать в `.env.local`.

Способ входа зависит от платформы. Для Bitrix — скилл **`bitrix-login`**: одноразовый
PHP-мост вместо формы входа (капча), вход по LOGIN или EMAIL, удаление файла после
проверки. Для другой платформы — свой способ, его описывает `project-config.md`.

## Что проверять

- Элемент виден, кликабелен, состояние меняется.
- Счётчики и списки совпадают с БД.
- Пустое состояние, загрузка, ошибка.
- Модалки: открытие, закрытие, «Отмена» не сохраняет.
- Формы: кнопка сохранения блокируется/разблокируется корректно.
- После сохранения данные остаются после перезагрузки.
- Негативные кейсы: чужой пользователь не видит данные, неверные данные дают понятную ошибку.
- Адаптив: мобильная ширина не ломает блок.

## Поведение: scroll, scale, hover, анимации

Визуальный скриншот не доказывает поведение. Если требование описывает
изменение во времени/после действия/при смене состояния, проверяй его отдельным
сценарием и измеряй observable до/после.

Через MCP:

- `browser_run_code_unsafe` — для `page.mouse.wheel`, `page.hover`,
  `page.click`, `page.touchscreen`, `page.setViewportSize`;
- `browser_evaluate` — для `getBoundingClientRect`, `getComputedStyle`,
  `transform`, `scrollX/scrollY`, `scrollLeft`, `aria-*`, классов;
- `browser_take_screenshot` — before/after;
- `browser_console_messages` / `browser_network_requests` — ошибки.

Общие правила:

1. Зафиксируй viewport/device, URL и стабильность данных.
2. Дождись `document.fonts.ready` и загрузки изображений; для behavior не
   отключай анимацию.
3. Сними before: bbox, computed styles, `transform`, `scrollX/Y`, активный
   индекс, `aria-*`.
4. Выполни триггер: scroll/wheel/hover/click/touch/resize.
5. Сними after; для анимаций — в 0/250/500 мс.
6. Сравни с reference/expected в пределах tolerance.
7. Сохрани `measurements.json`, before/after screenshots, trace/video.

Reference: если требование «как на текущем сайте» или «как было», сравнивай с
live-сайтом или чистой веткой `main`/`stage` до правок, а не с текущей
реализацией. Детали — скилл `visual-bugfix`, шаблоны
`visual-bugfix/templates/reference-capture.md` и
`visual-bugfix/templates/playwright-behavior.mjs`.

Частые сценарии:

- **scroll/pin/scale** — шагами скроллить, записывать `rect.top`, `position`,
  `transform`/`scale`, `window.scrollY`; проверить пин и рост.
- **hover** — `page.hover`, дождаться transition, снять
  `transform`/`background-color`; увести курсор, проверить возврат.
- **accordion** — клик, замеры `height`/`opacity` в 0/250/500 мс, duration и
  отсутствие скачков.
- **horizontal scroll / slider** — wheel/touch, записывать `scrollLeft`,
  активный индекс, `window.scrollY`; проверить паузу вертикального скролла и
  возобновление, обратное направление.
- **resize** — `setViewportSize`, сравнить пропорции/размеры с reference.

Если сценарий не воспроизводится или нет reference/состояния — это blocker или
`OPEN_QUESTION`, а не «визуально похоже».

## Артефакты

- Скриншоты ключевых состояний — в `.opencode/playwright-mcp`.
- В отчёт `test-N.md` — что проверено, что найдено, что исправлено.

## Запрещено

- Оставлять `tmp-login.php` и подобные файлы в репозитории.
- Проверять только happy path.
- Считать «страница открылась» полноценной проверкой.
- Хардкодить логин, пароль или адрес стенда в скилле, скрипте, шаблоне или отчёте.
- Проходить форму входа Bitrix вручную, если доступен мост из `bitrix-login`.
- Подбирать доступы или заводить нового пользователя вместо запроса у пользователя.
