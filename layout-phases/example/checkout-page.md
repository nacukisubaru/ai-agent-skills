# Иллюстрация: generic checkout page

Это пример разбиения, не шаблон. Названия, пути и порядок условны.

## Карта секций

```text
root: Checkout (FRAME)
depth: 1; sections: 5
| # | name | type | h |
|---|---|---|---|
| 1 | Global header | FRAME | 80 |
| 2 | Checkout intro | FRAME | 180 |
| 3 | Delivery form | FRAME | 520 |
| 4 | Order summary | FRAME | 520 |
| 5 | Global footer | FRAME | 240 |
```

## Фазы: сначала мокап, потом применение

### Mockup track

1. **Shared layout primitives** — только если на странице реально нужны общие
   токены/контейнеры, которых ещё нет. Не выдумывать дизайн-систему.
2. **Mockup: Header** — лого, меню, CTA в `mockup/02-header/index.html`.
3. **Mockup: Checkout intro** — заголовок и шаги.
4. **Mockup: Delivery form** — поля, валидация, состояния.
5. **Mockup: Order summary** — карточки, итог, sticky-поведение.
6. **Mockup assembly** (`kind: "acceptance"`) — `mockup/index.html` со всеми
   секциями; проверка швов; zip прикладывается к карточке.

### Apply track

7. **Apply: Header** — перенос готового мокапа в компонент, сохранение
   разметки/классов/CSS.
8. **Apply: Checkout intro**
9. **Apply: Delivery form**
10. **Apply: Order summary**

### Final acceptance

11. **Final acceptance** — реальная страница на 390/768/1366/1536, полная
    накладка, швы, регрессия предыдущих фаз.

## Почему не иначе

- Header и footer — отдельные регионы, потому что проверяются отдельно.
- Form и summary не объединены: у них разные состояния и разные baseline.
- Intro не объединён с form: у него свой фрейм и свои переносы.
- Мокап собирается целиком до первой apply-фазы: пользователь должен увидеть
  HTML/CSS до натягивания на проект.
- Apply не переписывает дизайн: он берёт готовый мокап и адаптирует под данные.
- Final acceptance — отдельная фаза, потому что швы между секциями не
  проверяются фазовыми гейтами.
