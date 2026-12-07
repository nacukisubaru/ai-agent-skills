# Пример: «Создать спор по сделке» — полный сценарий проверки

Это эталон для скилла `tool-for-testing`. По нему видно, что должна показать
тулза, какие строки появляются, какое событие приходит и как проверить
уведомление без CLI.

> Это пример мышления, а не шаблон для копирования. В другой задаче будут
> другие таблицы, события и каналы. Важна последовательность вопросов и
> принцип «человек видит каждый шаг».
>
> В этой задаче есть продавец и покупатель, поэтому в примере есть выбор
> пользователя и роль. В задаче без актора этих блоков быть не должно.

## Как агент думал

1. Что нажимает человек? — «Открыть спор» от стороны сделки.
2. Куда уходит запрос? — в пользовательский API Auction Core.
3. Что возвращается сразу? — `202` и `commandId`, не результат.
4. Где ждать результат? — `command.get`, статус `succeeded`.
5. Что появляется в RAD? — событие, проекция, история, дедупликация.
6. Что уходит дальше? — очередь уведомлений и письмо второй стороне.
7. Что должен увидеть человек? — каждый шаг с ID и статусом.
8. Что может пойти не так? — посторонний, дубль, конфликт версии, мок.

## 1. Что проверяем

Пользователь — сторона реальной сделки — открывает спор. Нужно увидеть всю
цепочку:

```text
кнопка в тулзе
  → RAD: пользовательская операция
  → Core: POST /auction/api/v1/settlements/{settlementId}/disputes
  → Core: 202 {commandId, status: queued}
  → RAD: GET /auction/api/v1/commands/{commandId}
  → Core: succeeded
  → Core: событие auction.dispute.changed, changeKind=dispute_opened
  → RAD: POST /api/internal/v1/auction/events
  → RAD: AuctionEventsController → AuctionEventDispatcher → SettlementEventHandler
  → RAD: DealProjectionService:
       rad_deal_event_receipts
       rad_deal_results
       rad_deal_history
       rad_deal_notification_dedup
  → RAD: DealNotificationService → rad_notification_events
  → RAD: обработчик уведомлений → rad_notifications + rad_notification_deliveries
  → RAD: кабинет + email (MailHog)
  → админка: карточка сделки, история, спор
```

## 2. Предусловия

- Реальный Auction Core, не мок. Адрес виден в тулзе, ping проходит.
- В Core есть сделка с продавцом и покупателем, у сделки известны
  `settlementId`, `auctionId`, `version`.
- В RAD включена тестовая тулза: тестовый/stage-контур и флаг.
- Доступ: администратор или группа «Сотрудники по сделкам и спорам».
- Запущены обработчики уведомлений.
- Доступен MailHog тестового контура.
- Тестовые пользователи — реальные стороны сделки, не администратор.

Если Core недоступен или это мок — тулза должна показать красный статус и
запретить действия. Нельзя проверять цепочку на моке.

## 3. Матрица проверки

| № | Шаг | Действие | Ожидаемый запрос | Ожидаемая запись | Ожидаемое событие | Ожидаемая очередь | Что видно |
|---|---|---|---|---|---|---|---|
| 1 | Выбор | Выбрать продавца/покупателя и сделку | — | — | — | — | Роль, статус, `version`, `settlementRevision`, сроки |
| 2 | Отправка | «Открыть спор», причина, описание | `POST /auction/api/v1/settlements/{id}/disputes` + `Idempotency-Key` | — | — | — | HTTP, `202`, `commandId` |
| 3 | Команда | Подождать `command.get` | `GET /auction/api/v1/commands/{commandId}` | — | — | — | `queued` → `succeeded`, `result` |
| 4 | Событие | Дождаться доставки | — | `rad_deal_event_receipts` | `auction.dispute.changed`, `dispute_opened` | — | `eventId`, ревизия, статус |
| 5 | Проекция | Открыть панель | — | `rad_deal_results` | — | — | `DISPUTE_ID`, статус, ревизия |
| 6 | История | Открыть историю | — | `rad_deal_history` | — | — | Запись `dispute_opened`, автор, дата |
| 7 | Дедуп | Проверить уведомление | — | `rad_deal_notification_dedup` | — | — | Ключ, получатель |
| 8 | Очередь | Открыть очередь | — | `rad_notification_events` | — | `deal.dispute_opened` | Тип, статус, попытки |
| 9 | Доставка | Открыть журнал | — | `rad_notifications`, `rad_notification_deliveries` | — | email / кабинет | Статус доставки |
| 10 | Письмо | Открыть MailHog | — | — | — | — | Одно письмо второй стороне |
| 11 | Админка | Открыть карточку | — | — | — | — | Спор, история, документы |
| 12 | Повтор | Повторить событие | — | Без новой строки | Дубль | Без нового письма | `duplicate` |

## 4. Что именно появляется в таблицах

### `rad_deal_event_receipts`

Одна строка на `eventId`:

- `EVENT_ID` — ID события Core;
- `EVENT_TYPE` — `auction.dispute.changed`;
- `SETTLEMENT_ID`, `AUCTION_ID`;
- `SETTLEMENT_REVISION` — ревизия открытия спора;
- `PAYLOAD_HASH` — защита от конфликта;
- `PROCESSING_RESULT` — `accepted` / `duplicate`;
- `OCCURRED_AT`.

Повтор того же `eventId` не создаёт новую строку и не создаёт второе письмо.

### `rad_deal_results`

Одна строка на сделку:

- `SETTLEMENT_ID`, `AUCTION_ID`, `LOT_ID`;
- `SELLER_USER_ID`, `BUYER_USER_ID`;
- `STATUS`, `VERSION`, `SETTLEMENT_REVISION`;
- `RESULT_OUTCOME`, `RESULT_REASON_CODE`, `RESULT_FAULT_USER_ID`;
- `DISPUTE_ID`, `DISPUTE_STATUS`, `DISPUTE_REASON_CODE`;
- `APPEAL_ID`, `APPEAL_STATUS`;
- сроки, обеспечение;
- `LAST_LIVE_REVISION`, `SNAPSHOT_REVISION`, `LAST_SYNCED_AT`.

После открытия спора меняются `DISPUTE_ID`, `DISPUTE_STATUS`,
`SETTLEMENT_REVISION`.

### `rad_deal_history`

Запись `kind=event`, `type=dispute_opened`, `id` — устойчивый ID записи Core,
`settlementRevision` — ревизия, `actorUserId` — кто открыл.

### `rad_deal_statements`

Для открытия спора пусто. Заполняется после `dispute.statement`.

### `rad_deal_notification_dedup`

Строка на `eventId + notificationKey + recipientUserId`. Именно она не даёт
повтору события создать второе письмо.

### `rad_notification_events` → `rad_notifications` → `rad_notification_deliveries`

- `rad_notification_events` — событие уведомления;
- `rad_notifications` — запись в кабинете;
- `rad_notification_deliveries` — email/push и статус доставки.

## 5. Что должна показать тулза

На одном экране, без CLI:

```text
[✓] Запрос сформирован
    POST /auction/api/v1/settlements/.../disputes
    Idempotency-Key: ...
[✓] Core принял
    202, commandId=...
[✓] Команда выполнена
    succeeded, result={...}
[✓] Событие получено
    auction.dispute.changed, dispute_opened, revision=...
[✓] Проекция обновлена
    rad_deal_results: DISPUTE_ID=..., STATUS=...
[✓] История добавлена
    rad_deal_history: dispute_opened, actor=...
[✓] Уведомление задедуплицировано
    rad_deal_notification_dedup: ...
[✓] Уведомление в очереди
    rad_notification_events: deal.dispute_opened
[✓] Доставка
    кабинет / email, статус
[✓] Письмо в MailHog
    1 письмо, получатель — вторая сторона
```

У каждого шага — ссылка на строку, ID, время, ошибка, кнопка «Повторить»,
где это безопасно.

## 6. Негативные проверки

| Кейс | Ожидание |
|---|---|
| Посторонний пользователь | 403/404, данные не меняются, значения не утекают |
| Чужая роль | Операция отклонена |
| Прямой URL без прав | 403/404 |
| Нет CSRF | Отклонено |
| Повтор того же `Idempotency-Key` | Та же команда, без дубля |
| Новый ключ при неизвестном результате | Не создавать, сначала сверить |
| Устаревший `expectedVersion` | Понятное сообщение, без подмены версии |
| `202` без `command.get` | Не считать успехом |
| Повтор события | `duplicate`, без второго письма |
| Пропуск ревизии | 409 `SETTLEMENT_REVISION_GAP`, повтор |
| Конфликт ревизии | 409 `SETTLEMENT_REVISION_CONFLICT` |
| Core недоступен | Явная ошибка, без фиктивного успеха |
| Core — мок | Красный баннер, действия disabled |

## 7. Что проверяет человек

1. Выбирает продавца/покупателя и сделку.
2. Видит роль и состояние.
3. Нажимает «Открыть спор».
4. Видит `202` и `commandId`.
5. Видит `command.get` → `succeeded`.
6. Видит событие и ревизию.
7. Видит строку проекции и истории.
8. Видит дедупликацию и очередь уведомлений.
9. Видит письмо в MailHog и уведомление в кабинете.
10. Открывает карточку сделки в админке и видит спор.
11. Повторяет событие и убеждается, что второго письма нет.
12. Пробует постороннего и получает отказ.

## 8. Частые ошибки

- Проверять только `202` и говорить «работает».
- Проверять на моке и принимать `MOCK_ROUTE_NOT_FOUND` за ошибку Core.
- Запускать CLI-скрипт и не показывать цепочку человеку.
- Не проверять `rad_deal_event_receipts` и дедупликацию.
- Не проверять фактическое письмо.
- Дублировать карточку сделки вместо ссылки в админку.
- Писать напрямую в PostgreSQL Core вместо диагностического endpoint.
- Показывать технические коды вместо понятных состояний.

## 9. Definition of done для этого примера

- Тулза открывается в «Сервисах» на контуре с реальным Core.
- Виден адрес Core и статус `real`.
- Спор открывается от продавца и от покупателя.
- Видна вся цепочка до письма.
- Повтор не создаёт дублей.
- Посторонний получает отказ.
- Карточка в админке показывает спор и историю.
- Есть скриншоты, лог тулзы и отчёт.
