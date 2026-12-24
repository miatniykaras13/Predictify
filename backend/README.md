# Predictify Backend — общая основа

API работает на Node.js, TypeScript и Fastify. Для доступа к PostgreSQL используется Prisma ORM 7 с адаптером `@prisma/adapter-pg`. Команды ниже выполняются из каталога `backend`.

## Требования

- Node.js 24
- Docker / Docker Compose
- npm

## Локальный запуск

Для запуска всего приложения из корня выполните `docker compose up --build -d` после [настройки корневого .env](../README.md#запуск-проекта-через-docker-compose). Сервис migrate применяет миграции автоматически. Compose передаёт переменные контейнерам напрямую. Файл `backend/.env` нужен только для запуска Node.js или Prisma CLI на хосте.

Для запуска API на хосте сначала запустите только инфраструктуру из корня проекта.

```bash
docker compose up -d --wait postgres mailpit minio
cd backend
cp .env.example .env
```

В `backend/.env` замените `REPLACE_ME` в `DATABASE_URL` значением `POSTGRES_PASSWORD` из корневого файла и перенесите значения `ACCESS_SECRET`, `REFRESH_SECRET`, `CODE_SECRET`. Сохраните локальные адреса PostgreSQL и SMTP. При повторном запуске используйте уже настроенные файлы.

```bash
npm ci
npm run migrate:up
npm run dev
```

Проверки:

```bash
curl http://localhost:3000/api/health
curl http://localhost:3000/api/ready
```

`/api/health` проверяет, что процесс API запущен. `/api/ready` читает `app.users` через Prisma и возвращает HTTP 503, если база недоступна или таблица ещё не создана.

## Регистрация и вход

При запуске вне Docker для frontend из корня проекта выполните `npm ci`, затем `API_PROXY_TARGET=http://127.0.0.1:3000 npm run dev -w frontend`. Откройте http://localhost:5173/register. Шестизначный код появится в [Mailpit](http://127.0.0.1:8025). После подтверждения вход выполняется автоматически. Для повторного входа откройте /login.

Укажите в APP_ORIGIN точный origin интерфейса без завершающего слеша. В production необходимы HTTPS, отдельные случайные ключи по 32 байта в hex, SMTP_HOST, SMTP_PORT, SMTP_FROM и при необходимости SMTP_USER и SMTP_PASSWORD. Порт 465 использует TLS с начала соединения, на других портах в production требуется STARTTLS. Не публикуйте Mailpit.

Серверные проверки `getOptionalActor` и `requireActor` экспортируются из `src/auth/sessions.ts`. На клиенте используйте `session.request` из `features/auth/session`. Контракт описан в [документации аккаунтов](../docs/accounts.md). Правила расчёта баланса и доступа к личной истории описаны в [контракте результатов](../docs/results.md).

Лимиты за скользящий час хранятся в PostgreSQL. На адрес и IP соответственно разрешено 5 и 30 запросов отправки, 25 и 150 проверок кода, 30 и 150 попыток входа. На IP разрешено 600 запросов refresh. Учитываются и отклонённые попытки. За обратным прокси без настройки доверенных адресов IP будет адресом прокси.

Для интеграционных тестов задайте DATABASE_URL отдельной тестовой БД, выполните `npm run migrate:up` и `AUTH_INTEGRATION=1 npm test`. Тесты создают случайные учётные записи и подменяют доставку писем. Без этого флага тесты PostgreSQL пропускаются.

## Миграции

Модели хранятся в [prisma/schema.prisma](prisma/schema.prisma), история Prisma Migrate — в [prisma/migrations](prisma/migrations). CLI и приложение читают `DATABASE_URL` из окружения или `backend/.env`. Параметры `DB_POOL_MAX` и `DB_IDLE_TIMEOUT_MS` задают размер пула и время простоя соединений приложения.

**Для перехода со старых миграций нужна пустая база.** Для старой схемы используйте отдельную пустую базу. Команда `docker compose down -v` удаляет оба тома, включая объекты MinIO. Для обычной остановки используйте `docker compose down`.

При установке `npm ci` генерирует клиент в `generated/prisma`. В CI и при развёртывании применяйте сохранённые миграции командой `npm run migrate:up`. Для этого установите также devDependencies.

После изменения моделей выполните следующие команды в локальном окружении. Для создания миграции Prisma требуется право создать временную базу (shadow database).

```bash
npm run migrate:create -- add_example
# Проверьте новый migration.sql и добавьте необходимые ограничения PostgreSQL.
npm run migrate:up
npm run db:generate
```

Коммитьте схему и миграцию вместе. Начальная миграция сохраняет `GENERATED ALWAYS AS IDENTITY` и проверки `CHECK` для роли, длины имени и числа попыток. Проверяйте эти ограничения при изменении таблиц. Команда `npm run db:reset` удаляет данные и повторно применяет миграции. Перед запуском убедитесь, что `DATABASE_URL` указывает на локальную базу разработки.

## Работа с данными

Импортируйте общий `prisma` из `src/db/prisma.ts`. Внутри `prisma.$transaction` передавайте клиент транзакции во все связанные операции, включая `requireActor(request, tx)`. Для блокировок PostgreSQL модуль авторизации использует параметризованный `$executeRaw`. Блокировки по ключу защищают лимиты и заявки, а `FOR UPDATE` синхронизирует вход и ротацию сессии с изменениями записей.

## Результаты событий

После миграции `20261224040000_event_results` backend подбирает незавершённые расчёты при запуске и затем с интервалом `SETTLEMENT_POLL_MS` (10 000 мс по умолчанию). Размер порции задаёт `SETTLEMENT_BATCH_SIZE` (500 прогнозов по умолчанию). Для проверок команд и восстановления используйте `EVENTS_INTEGRATION=1 npm test -- test/results.integration.test.ts` с отдельной тестовой БД.

До первой записи результата порядок снятия миграции можно проверить на тестовой БД. Сначала снимите внешний ключ текущей версии вместе с колонкой, затем таблицы начислений, редакций и версий. После появления редакций эти таблицы содержат историю, поэтому сохраняйте их при откате приложения.

```sql
BEGIN;
DROP INDEX app.events_calculating_updated_id;
ALTER TABLE app.events DROP COLUMN current_version_id;
DROP TABLE app.forecast_awards, app.result_revisions, app.result_versions;
DROP INDEX app.forecasts_user_history, app.forecasts_event_id_id_key;
SELECT to_regclass('app.result_versions'), to_regclass('app.forecast_results');
ROLLBACK;
```

## Правила схемы

1. Каждое изменение PostgreSQL оформляется отдельной версионируемой миграцией.
2. Уже применённые миграции не редактируются; исправление делается новой миграцией.
3. Общая миграция содержит только инфраструктурные объекты, необходимые нескольким модулям.
4. Таблицы функциональных модулей добавляют владельцы соответствующих модулей.
5. Изменения общих контрактов/таблиц согласуются с владельцами смежных зон до merge.
6. Миграция должна быть повторяемо применима на чистой БД и иметь проверяемый rollback, если rollback технически допустим.
7. Для ограничений целостности предпочтительны ограничения PostgreSQL (`NOT NULL`, `UNIQUE`, `CHECK`, FK), а не только проверки в API.
8. Секреты и реальные `DATABASE_URL` не коммитятся.

## Gitflow и PR

Ветка:

```text
feature/<номер-issue>-<краткое-название>
```

Создаётся от `develop`. Коммиты — Conventional Commits, например:

```text
feat: add api readiness endpoint
docs: document database migrations
chore: add postgres compose service
```

PR направляется в `develop` и содержит:

- `Closes #<номер-issue>`;
- краткое описание результата;
- выполненные проверки;
- отметку о проверке миграций с чистой БД;
- ревью другого участника.

## Проверка создания БД с нуля

Укажите в `DATABASE_URL` пустую тестовую БД. Выполните команды после настройки окружения из раздела локального запуска.

```bash
npm ci
npm run migrate:up
npm run build
AUTH_INTEGRATION=1 npm test
```

После запуска API проверьте, что `/api/ready` возвращает `200` и `{"status":"ready","database":"up"}`.
