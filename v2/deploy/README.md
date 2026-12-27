# Переключение VPS с V1 на V2

Этот комплект предназначен для существующей установки в `/opt/dilms` с PostgreSQL 17, сетью `dilms_private`, Redis, TURN, локальным образом `dilms-tunnels:latest`, сертификатом `dilms` и таймерами systemd `dilms-renew`, `dilms-backup`. Перед применением проверить эти зависимости и содержимое обоих unit-файлов на конкретном сервере. Сборка клиента выполняется на рабочей машине. Снимки остаются на VPS.

| Компонент | Как работает после перехода |
| --- | --- |
| Прежний Compose | Остаются `db`, `redis`, `turn` и старое хранилище. Процессы `web`, `backend`, `mcp`, `tunnels` V1 остановлены. Не запускать весь прежний проект и не выполнять в нём `down`. |
| Новый Compose | В `/opt/dilms-v2` работают отдельные web, backend, MCP, воркер туннелей и закрытый S3 с TLS. Публичные порты получает только web. |
| Данные | Роли и базы `dilms_v2_preview` и `dilms_v2_live` разделены. V2 использует Redis DB 2, отдельные префиксы экземпляров, собственный том объектов и отдельные секреты. |
| Резервирование | Прежний таймер запускает [backup.sh](backup.sh) для V2. Успешные копии попадают в `backups`. Сохраняется прежний срок ротации в семь дней. Каталог `snapshots` с финальным снимком V1 в эту ротацию не входит. |

## До остановки V1

Проверить [правила переноса](../../docs/architecture/migration.md). Для новой поставки собрать клиент из того же чистого коммита, которым отмечены сервер и импортёр. В корне проекта выполнить следующие команды.

```sh
set -eu
npm --prefix v2/frontend ci
npm --prefix v2/frontend run build
dest=$(mktemp -d)
mkdir -p "$dest/src/v2/frontend"
git archive HEAD v2/backend v2/pyproject.toml v2/uv.lock v2/mcp v2/deploy \
  v2/tools/export_v1.py apps/backend/studio infra/nginx | tar -xf - -C "$dest/src"
git rev-parse HEAD > "$dest/src/REVISION"
cp -R v2/frontend/dist "$dest/src/v2/frontend/"
(cd "$dest" && COPYFILE_DISABLE=1 tar -czf release.tgz src && shasum -a 256 release.tgz)
```

Передать архив по проверенному SSH-соединению в **новый** каталог `/opt/dilms-v2` с правами 0700. Сверить SHA-256, распаковать архив. Следующие команды выполняются в этом каталоге под управлением оператора. Не выводить `docker compose config` с секретами. Скопировать проверенную ревизию V1 в `V1_REVISION` после сравнения исходников и миграций с экспортёром.

```sh
set -eu
umask 077
cp src/v2/deploy/{*.py,*.sh,dilms-*.conf,compose.yaml} .
cp /opt/dilms/REVISION V1_REVISION
tag=$(cut -c1-7 src/REVISION)
for service in backend web mcp tunnels; do
  docker build -f "src/v2/deploy/$service.Dockerfile" -t "dilms-v2-$service:$tag" src
done
python3 prepare.py
cp .env.preview .env
docker compose config --quiet
docker compose up -d storage
flock -n /opt/dilms/.deploy.lock bash transfer.sh preview
docker compose up -d --wait --wait-timeout 120 web tunnels
python3 probe.py
docker compose stop web mcp tunnels backend
export_dir="$(cat .preview-verified)/work/export"
docker compose run --rm --no-deps -T -e V2_REQUEST_METRICS=0 \
  -v "$export_dir:/snapshot:ro" backend python manage.py shell --verbosity 0 < roles.py
cp .preview-verified .roles-verified
docker compose --env-file .env.live run --rm --no-deps -T -e V2_MAINTENANCE=1 \
  backend python manage.py migrate --noinput
```

[prepare.py](prepare.py) выполняется однократно. Проверьте доступность выбранных локальных портов перед запуском. Не публикуйте репетицию. [roles.py](roles.py) проверяет роли, флаг публикации, соответствие паролей и доступ к занятиям на копии, откатывая изменения. Проверить запись, чтение, удаление пробного объекта и отказ анонимному клиенту в хранилище репетиции. Отдельно проверить место, запас памяти и отсутствие подключений между соседними базами.

## Окно обслуживания

При согласованном переходе выполнить `bash cutover.sh` из каталога установки в сеансе, независимом от подключения оператора. [Сценарий](cutover.sh) проверяет отсутствие активного урока, останавливает писателей V1, снимает ещё одну копию, сверяет импорт и запускает V2 на локальных портах. После успешного HTTPS-запроса и перенастройки systemd он переводит web на прежние порты. Точный путь к последнему проверенному снимку записан в `.live-verified`.

До открытия трафика при отказе сценарий пытается запустить V1. Проверить фактические порты и состояние процессов. При обрыве во время публикации сначала установить, могла ли V2 принять изменения. После открытия V2 прежнюю БД оставлять закрытой для приложения. Возврат на неё приведёт к потере новых записей. Сеансы, приглашения, OAuth и туннели требуют нового входа или выпуска полномочий.

## Эксплуатация

Проверить `docker compose ps`, `python3 probe.py`, вход извне и таймеры systemd. Выполнить `systemctl start dilms-backup.service`, проверить `SHA256SUMS` и восстановить дамп в отдельную закрытую БД через `pg_restore --no-owner --no-acl -e`. Сверить объекты с размерами и хешами таблицы `media_storedobject`. После приёмки закрыть роль и БД репетиции для входа.

Копия таймера содержит дамп PostgreSQL и архив неизменяемых объектов в ключах относительно префикса экземпляра. При восстановлении использовать изолированное хранилище, исключить повторную активацию старых сеансов и подключений до разрешения трафика. У [офлайн-копии studio_copy](../README.md#перенос-и-восстановление) собственный формат. Хранить окружение и ключи отдельно от копий, следить за местом, сроками публичного и внутреннего сертификатов и настроить защищённую внешнюю копию. Локальный снимок не защищает от потери VPS.
