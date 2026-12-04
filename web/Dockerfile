# The step CLI (certificate from a private CA over ACME) on Alpine, plus Python for the server,
# which uses the standard library only.
FROM smallstep/step-cli:0.28.6
USER root
RUN apk add --no-cache python3
COPY server.py entrypoint.sh index.html app.js sw.js voce.webmanifest speech-test.html speech-test.webmanifest /app/
USER step
ENV STEPPATH=/tmp/step PYTHONDONTWRITEBYTECODE=1
EXPOSE 80 443
ENTRYPOINT ["/app/entrypoint.sh"]
CMD ["python3", "/app/server.py"]
