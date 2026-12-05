# Python for the server (standard library only) and acme.sh for its Let's Encrypt certificate
# (DNS-01 on Cloudflare), with what acme.sh needs, on Alpine: curl, openssl, and GNU date (busybox's
# cannot parse the certificate's end date).
FROM alpine:3.21.3
ARG ACME_VERSION=3.1.6
RUN apk add --no-cache python3 curl openssl coreutils \
    && mkdir -p /opt/acme.sh \
    && curl -fsSL https://github.com/acmesh-official/acme.sh/archive/refs/tags/${ACME_VERSION}.tar.gz \
       | tar xz -C /opt/acme.sh --strip-components=1
COPY server.py entrypoint.sh index.html app.js sw.js speech-test.html speech-test.webmanifest /app/
USER nobody
ENV PYTHONDONTWRITEBYTECODE=1
EXPOSE 443
ENTRYPOINT ["/app/entrypoint.sh"]
CMD ["python3", "/app/server.py"]
