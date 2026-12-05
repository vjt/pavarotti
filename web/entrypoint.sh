#!/bin/sh
# Get the Let's Encrypt certificate for VOCE_DOMAIN on first start (acme.sh, DNS-01 on Cloudflare:
# nothing exposed to the internet), check renewals daily, then run the CMD. acme.sh state lives in
# /acme (${VOCE_ACME}); the server picks up a renewed certificate by itself.
set -eu
: "${VOCE_DOMAIN:?}"
acme() { /opt/acme.sh/acme.sh --home /opt/acme.sh --config-home /acme "$@"; }

if [ ! -s /acme/live/fullchain.pem ]; then
	rc=0
	acme --issue --server letsencrypt --dns dns_cf -d "$VOCE_DOMAIN" --keylength ec-256 \
		--dnssleep 30 || rc=$?   # no propagation check (it wants DoH): Cloudflare is fast
	[ "$rc" = 0 ] || [ "$rc" = 2 ] || exit "$rc"   # 2 = already issued, just not installed
	mkdir -p /acme/live
	acme --install-cert -d "$VOCE_DOMAIN" --ecc \
		--key-file /acme/live/key.pem --fullchain-file /acme/live/fullchain.pem
fi

# acme.sh saved the Cloudflare credentials in /acme; the server doesn't need them.
unset CF_Token CF_Zone_ID
(while :; do acme --cron || true; sleep 86400; done) &
exec "$@"
