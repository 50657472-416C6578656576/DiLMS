#!/bin/sh
# Before the first certificate is issued only the ACME challenge directory is public.
set -eu
conf=/etc/nginx/conf.d/default.conf
cert=/etc/letsencrypt/live/dilms
if [ -s "$cert/fullchain.pem" ] && [ -s "$cert/privkey.pem" ]; then
    export HTTP_ACTION="return 308 https://$SITE_HOST:$HTTPS_PORT\$request_uri"
    export READY_ACTION='empty_gif'
else
    export HTTP_ACTION='return 503'
    export READY_ACTION='return 503'
    echo "Waiting for TLS certificate. Only HTTP-01 challenges are available." >&2
fi
envsubst '${HTTP_ACTION} ${READY_ACTION}' < /opt/dilms/http.template > "$conf"
if [ "$READY_ACTION" = 'empty_gif' ]; then
    envsubst '${SITE_HOST} ${HTTPS_PORT}' < /opt/dilms/https.template >> "$conf"
fi
nginx -t
exec nginx -g 'daemon off;'
