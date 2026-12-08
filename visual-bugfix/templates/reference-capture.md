# Reference capture

Reference — это эталон, с которым сравнивается текущая реализация. Не путать
с «до/после» в рабочей ветке.

## Выбор источника

| Формулировка | Reference |
|---|---|
| «как на текущем сайте», «как сейчас» | live URL текущего сайта/стенда |
| «как было», «как в прошлой реализации» | чистая ветка `main`/`stage`/reference-branch до правок |
| «как в макете» для визуала | Figma frame / PNG |
| «как в макете» для поведения без описания | `OPEN_QUESTION`, уточнить источник |
| «как в рабочей ветке» | только «до/после» внутри задачи, не reference |

## Live

1. Зафиксируй URL, дату, viewport, устройство.
2. Проверь, что данные те же, что на проверяемой странице.
3. Сними скриншоты, bbox/computed styles и behavior-замеры.
4. Сохрани `meta.json` + artifacts; если контент динамический, отметь это.

## Branch / прошлая реализация

1. `git worktree add --detach <tmp-dir> <ref>` от `origin/main`,
   `origin/stage` или reference-branch.
2. Запусти проектный preview/команду; не используй изменённую рабочую ветку.
3. Сними те же замеры, что и для текущей страницы.
4. Сохрани `meta.json` с `ref`, `sha`, `url`, временем, viewport.
5. Reference-worktree не редактируй.

## meta.json

```json
{
  "type": "live|branch",
  "source": "https://... | origin/main",
  "ref": "origin/main",
  "sha": "<sha>",
  "url": "http://...",
  "viewport": { "width": 1536, "height": 1000 },
  "device": "desktop|mobile",
  "captured_at": "<iso>",
  "data_assumptions": ["<что совпадает/не совпадает>"],
  "artifacts": ["before.png", "measurements.json", "trace.zip"]
}
```

Если reference недоступен — не подменяй его текущей реализацией. Зафиксируй
`OPEN_QUESTION` и остановись.
