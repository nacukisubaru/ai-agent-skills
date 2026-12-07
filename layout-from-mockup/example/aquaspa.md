# Пример: page-level проект (Zavidovo Aqua & Spa)

> Это пример, не шаблон. Источник истины — `.opencode/project-rules.md`
> проекта. Не копируй пути и префиксы без проверки правил.

## Что говорит проект

- Новый интерфейс изолируется префиксом `zv-...` и scoped reset.
- Компонент — `local/components/zavidovo/<name>/templates/.default/style.css`.
- Страница — `local/templates/main/spa/` (или `<template>/<feature>/`):
  `tokens.css`, `base.css`, `header.css`, `footer.css`, `sections.css`;
  при необходимости — `sections/*.css`.
- Подключение — `Asset::getInstance()->addCss()` в `header.php` под условием
  `GetCurDir() === '/spa/'`.
- Порядок: `tokens → base → header → footer → sections`.
- Один общий `style.css` на всю вёрстку не создавать.
- `local/templates/*/static/dist/style.css` не трогать и не удалять.

## Как выглядит решение

Поверхность — страница `/spa/`:

```text
local/templates/main/spa/
  tokens.css
  base.css
  header.css
  footer.css
  sections.css
```

Компонент внутри страницы:

```text
local/components/zavidovo/<name>/
  templates/.default/
    style.css
```

Подключение в `header.php`:

```php
if (GetCurDir() === '/spa/') {
    Asset::getInstance()->addCss($templatePath . '/spa/tokens.css');
    Asset::getInstance()->addCss($templatePath . '/spa/base.css');
    Asset::getInstance()->addCss($templatePath . '/spa/header.css');
    Asset::getInstance()->addCss($templatePath . '/spa/footer.css');
    Asset::getInstance()->addCss($templatePath . '/spa/sections.css');
}
```

Чего не делаем:

- не создаём один общий `style.css` на всю страницу;
- не пишем в `static/dist/style.css`;
- не используем `zv-` в другом проекте;
- не подключаем страничные стили глобально на все страницы.

## Префикс

Проект задаёт `zv-<feature>-...`. Это правило проекта, а не скилла.

## Что зафиксировать в plan.md

- стили страницы — в `local/templates/main/spa/`;
- префикс — `zv-`;
- порядок — `tokens → base → header → footer → sections`;
- подключение — `Asset::addCss()` под `GetCurDir() === '/spa/'`;
- `static/dist` не трогаем.

## Чему учит пример

Проект может быть page-level. Тогда компонентный `style.css` из другого проекта
— недостаточно. Скилл должен прочитать правила и выбрать page-level путь,
префикс и порядок подключения.
