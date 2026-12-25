#!/bin/sh
# A private relay for *both* ends of one-to-one calls. It may send UDP only
# to allocations on this same container, never to the host, LAN or Internet.
set -eu
umask 077
case "${RTC_TURN_SECRET:-}" in
  *[!A-Za-z0-9._~-]*|'') echo 'Set RTC_TURN_SECRET to a URL-safe random string' >&2; exit 1;;
esac
test "${#RTC_TURN_SECRET}" -ge 32 || exit 1
set -- $(hostname -i)
test "$#" -eq 1 || { echo 'Attach the relay to one IPv4-only network' >&2; exit 1; }
ip=$1
case "$ip" in *[!0-9.]*|'') exit 1;; esac
cat > /tmp/turnserver.conf <<EOF
listening-ip=$ip
relay-ip=$ip
listening-port=3478
min-port=49160
max-port=49200
realm=dilms
fingerprint
use-auth-secret
static-auth-secret=$RTC_TURN_SECRET
user-quota=6
total-quota=32
max-bps=1000000
bps-capacity=8000000
max-allocate-lifetime=600
stale-nonce=600
relay-threads=1
no-cli
no-tls
no-dtls
no-tcp-relay
no-multicast-peers
no-software-attribute
no-rfc5780
no-stun
denied-peer-ip=0.0.0.0-255.255.255.255
denied-peer-ip=::-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff
allowed-peer-ip=$ip
pidfile=/tmp/coturn.pid
log-file=stdout
simple-log
EOF
unset RTC_TURN_SECRET
exec turnserver -c /tmp/turnserver.conf
