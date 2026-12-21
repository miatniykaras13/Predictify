# Predictify Backend — общая основа

Каркас Node.js API и PostgreSQL для общей подготовки проекта Predictify.
Технологический стек: Node.js + TypeScript + Fastify + pg + node-pg-migrate.

## Требования

- Node.js 24
- Docker / Docker Compose
- npm

## Локальный запуск

```bash
cp .env.example .env
for key in ACCESS_SECRET REFRESH_SECRET CODE_SECRET; do
  sed -i "s/^$key=.*/$key=$(openssl rand -hex 32)/" .env
done
npm ci
docker compose up -d postgres mailpit
npm run migrate:up
npm run dev
```

Проверки:

```bash
curl http://localhost:3000/api/health
curl http://localhost:3000/api/ready
```

`/health` проверяет, что процесс API запущен. `/ready` дополнительно проверяет соединение с PostgreSQL и возвращает HTTP 503 при недоступной БД.

## Регистрация и вход

Выполняйте команды запуска в каталоге backend при первой настройке на Linux. Сохраните существующий файл .env при повторном запуске. Для frontend из корня проекта выполните `npm ci`, затем `API_PROXY_TARGET=http://127.0.0.1:3000 npm run dev -w frontend`. Откройте http://localhost:5173/register. Шестизначный код появится в [Mailpit](http://127.0.0.1:8025). После подтверждения вход выполняется автоматически. Для повторного входа откройте /login.

Укажите в APP_ORIGIN точный origin интерфейса без завершающего слеша. В production необходимы HTTPS, отдельные случайные ключи по 32 байта в hex, SMTP_HOST, SMTP_PORT, SMTP_FROM и при необходимости SMTP_USER и SMTP_PASSWORD. Порт 465 использует TLS с начала соединения, на других портах в production требуется STARTTLS. Не публикуйте Mailpit.

Серверные проверки `getOptionalActor` и `requireActor` экспортируются из `src/auth/sessions.ts`. На клиенте используйте `session.request` из `features/auth/session`. Контракт описан в [документации аккаунтов](../docs/accounts.md). Баланс нового пользователя определяется отсутствием начислений в модуле #18.

Лимиты за скользящий час хранятся в PostgreSQL. На адрес и IP соответственно разрешено 5 и 30 запросов отправки, 25 и 150 проверок кода, 30 и 150 попыток входа. На IP разрешено 600 запросов refresh. Учитываются и отклонённые попытки. За обратным прокси без настройки доверенных адресов IP будет адресом прокси.

Для интеграционных тестов задайте DATABASE_URL отдельной тестовой БД, выполните `npm run migrate:up` и `AUTH_INTEGRATION=1 npm test`. Тесты создают случайные учётные записи и подменяют доставку писем. Без этого флага тесты PostgreSQL пропускаются.

## Миграции

Создание:

```bash
npm run migrate:create -- add_<short_name>
```

Применение:

```bash
npm run migrate:up
```

Откат последней миграции:

```bash
npm run migrate:down
```

Полный пересоздающий сценарий локальной БД:

```bash
npm run db:reset
```

Для CI/нового окружения: создать пустую PostgreSQL БД, задать `DATABASE_URL`, затем выполнить `npm run migrate:up`.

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

Для проверки на чистом окружении:

```bash
docker compose down -v
docker compose up -d postgres
npm run migrate:up
npm run build
npm test
```

После этого `/api/ready` должен вернуть `200` и `{"status":"ready","database":"up"}`.
