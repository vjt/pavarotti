# Python for the server, and acme.sh for its Let's Encrypt certificate (DNS-01 on Cloudflare), with what
# acme.sh needs, on Alpine: curl, openssl, and GNU date (busybox's cannot parse the certificate's end date).
# Web Push: Alpine's http-ece (and cryptography), and py_vapid, which Alpine lacks: its wheel, pure Python,
# hash-checked; 1.9.2 is the last that takes Alpine 3.21's cryptography 44 (1.9.4 wants 46).
FROM alpine:3.21.3
ARG ACME_VERSION=3.1.6
ARG VAPID="py-vapid==1.9.2 --hash=sha256:4ccf8a00fc54f1f99f66fb543c96f2c82622508ad814b6e9225f2c26948934d7"
RUN apk add --no-cache python3 py3-http-ece curl openssl coreutils \
    && apk add --no-cache --virtual .pip py3-pip \
    && echo "$VAPID" > /tmp/req.txt \
    && pip install --no-cache-dir --no-deps --require-hashes --break-system-packages -r /tmp/req.txt \
    && apk del .pip && rm /tmp/req.txt \
    && mkdir -p /opt/acme.sh \
    && curl -fsSL https://github.com/acmesh-official/acme.sh/archive/refs/tags/${ACME_VERSION}.tar.gz \
       | tar xz -C /opt/acme.sh --strip-components=1
COPY server.py entrypoint.sh index.html app.js sw.js rnnoise.js speech-test.html speech-test.webmanifest /app/
COPY rnnoise/ /app/rnnoise/
COPY pdfjs/ /app/pdfjs/
USER nobody
ENV PYTHONDONTWRITEBYTECODE=1
EXPOSE 443
ENTRYPOINT ["/app/entrypoint.sh"]
CMD ["python3", "/app/server.py"]
