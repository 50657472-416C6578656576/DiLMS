#!/bin/bash
# Specific to the existing DiLMS Compose installation and its two systemd timers.
set -euo pipefail
umask 077
cd /opt/dilms-v2
exec 9>/opt/dilms/.deploy.lock
flock -n 9
old() { (cd /opt/dilms && docker compose "$@"); }
admin() { old exec -T db psql -XAtq -v ON_ERROR_STOP=1 -U postgres -d "$@"; }
quiet() {
    test "$(admin dilms -c "SELECT count(*) FROM studio_lesson WHERE class_until > now() OR
        (deleted_at IS NULL AND status <> 'cancelled' AND start < now() + interval '15 min'
         AND start + duration*interval '1 minute' > now())")" = 0
    test "$(admin dilms -c 'SELECT count(*) FROM studio_callseat')" = 0
}
test "$(cat /opt/dilms/REVISION)" = "$(cat V1_REVISION)"
test -s .preview-verified
cmp .preview-verified .roles-verified
test ! -e .live-verified
test ! -e .public
test "$(admin dilms_v2_live -c 'SELECT count(*) FROM auth_user')" = 0
test "$(old ps --status running -q web backend mcp tunnels | wc -l)" = 4
test -z "$(docker compose ps --status running -q web backend mcp tunnels)"
grep -qx 'INSTANCE=preview' .env
grep -qx 'INSTANCE=live' .env.live
grep -qx 'DATABASE=dilms_v2_live' .env.live
test "$(grep -c '^BIND_.*=127\.0\.0\.1:[0-9]*$' .env)" = 2
test "$(grep '^HTTPS_PORT=' /opt/dilms/.env)" = "$(grep '^HTTPS_PORT=' .env.live)"
test "$(grep '^SITE_HOST=' /opt/dilms/.env)" = "$(grep '^SITE_HOST=' .env.live)"
for service in dilms-renew dilms-backup; do
    test "$(systemctl show -p ActiveState --value "$service.service")" = inactive
    test ! -e "/etc/systemd/system/$service.service.d/90-dilms-v2.conf"
done
cp .env .env.rehearsal
cp .env.live .env.local
grep '^BIND_' .env.rehearsal >> .env.local
docker compose --env-file .env.local config --quiet
port=$(sed -n 's/^HTTPS_PORT=//p' .env.live)
cp .env.live .env.public
printf 'BIND_HTTP=0.0.0.0:80\nBIND_HTTPS=0.0.0.0:%s\n' "$port" >> .env.public
docker compose --env-file .env.public config --quiet
quiet
rollback() {
    code=$?
    if [ "$code" -ne 0 ] && [ ! -e .public ]; then
        set +e
        echo 'Stopping the unpublished V2. Reopening V1.'
        docker compose stop web tunnels mcp backend
        cp .env.rehearsal .env
        for service in dilms-renew dilms-backup; do
            file="/etc/systemd/system/$service.service.d/90-dilms-v2.conf"
            if [ -f "$file" ]; then mv "$file" "$service.failed.conf"; fi
        done
        systemctl daemon-reload
        old start backend mcp web tunnels
    fi
    exit "$code"
}
trap rollback EXIT
echo "V1 drain $(date -u +%FT%TZ)"
old stop -t 25 web tunnels mcp backend
quiet
test "$(admin dilms -c "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND usename='dilms'")" = 0
bash transfer.sh live
users="COPY (SELECT id, username, password, is_active FROM auth_user ORDER BY id) TO STDOUT"
before=$(admin dilms -c "$users" | sha256sum)
after=$(admin dilms_v2_live -c "$users" | sha256sum)
test "$before" = "$after"
test "$(admin dilms_v2_live -c 'SELECT count(*) FROM django_session')" = 0
echo 'All user IDs, logins, password hashes and active flags match. No sessions copied.'
cp .env.local .env
docker compose up -d --wait --wait-timeout 120 web tunnels
python3 probe.py
# The scheduled renewal keeps the same certificate and HTTP-01 directory.
for service in dilms-renew dilms-backup; do
    install -d -m755 "/etc/systemd/system/$service.service.d"
    install -m644 "$service.conf" "/etc/systemd/system/$service.service.d/90-dilms-v2.conf"
done
systemctl daemon-reload
for service in dilms-backup dilms-renew; do
    test "$(systemctl show -p WorkingDirectory --value "$service.service")" = "$PWD"
done
docker compose exec -T web nginx -t
# Once the public listener is running, V1 must stay closed even if a probe fails.
cp .env.public .env
if ! docker compose up -d --no-deps web; then
    # A CLI error is ambiguous. Never reopen the old database if public writes were possible.
    if docker compose port web 443 2>/dev/null | grep -q "^0.0.0.0:$port$"; then
        date -u +%FT%TZ > .public
    fi
    exit 1
fi
date -u +%FT%TZ > .public
echo "V2 available $(cat .public)"
for attempt in {1..12}; do
    if python3 probe.py; then exit 0; fi
    sleep 2
done
exit 1
