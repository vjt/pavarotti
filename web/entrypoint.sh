#!/bin/sh
# Certificate from the private CA's ACME provisioner (http-01, step listening on :80 for a few seconds)
# when /certs holds none that verifies, a daily renewal check (mTLS with the current certificate, nothing
# on :80), then the CMD. The server picks up a renewed certificate by itself. One that lapses anyway
# stops the server: `restart: unless-stopped` brings the container back here, and a new one is issued.
set -eu
: "${VOCE_DOMAIN:?}" "${VOCE_CA_URL:?}"
CERT=/certs/cert.pem KEY=/certs/key.pem ROOT=/ca-root.crt

ca() { step ca "$@" --ca-url "$VOCE_CA_URL" --root "$ROOT"; }
valid() { step certificate verify "$CERT" --roots "$ROOT" --host "$VOCE_DOMAIN" >/dev/null 2>&1; }

if ! valid; then
	ca certificate "$VOCE_DOMAIN" /certs/new.crt /certs/new.key --provisioner "${VOCE_CA_PROVISIONER:-acme}" \
		--standalone --http-listen :80 --force
	mv /certs/new.key "$KEY"
	mv /certs/new.crt "$CERT"
fi

app=$$   # exec below keeps this pid
(while :; do
	ca renew --force --expires-in "${VOCE_RENEW_BEFORE:-240h}" "$CERT" "$KEY" || valid || kill "$app"
	sleep 86400
done) &
exec "$@"
