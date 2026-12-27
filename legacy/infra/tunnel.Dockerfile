ARG TARGETARCH
FROM python:3.13-slim-bookworm AS build
COPY --from=ghcr.io/astral-sh/uv:0.13.7 /uv /usr/local/bin/uv
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv export --no-dev --frozen --no-emit-project --format requirements-txt > /tmp/locked.txt \
 && uv pip install --target /app/runtime --no-cache -c /tmp/locked.txt cryptography

FROM scratch AS archive-amd64
# Docker checks upstream archives even when the version tag is served by a mirror.
ADD --checksum=sha256:efec9415c4a565f569d93cb535782428bf53d0ec9566afbb80a352e8525c192f https://github.com/openai/tunnel-client/releases/download/v0.0.23/tunnel-client-v0.0.23-linux-amd64.zip /client.zip
FROM scratch AS archive-arm64
ADD --checksum=sha256:eb2613d8d6dbcfdb6ed1babf9e7cedb031a4294e9ebddeead74b59621a06787a https://github.com/openai/tunnel-client/releases/download/v0.0.23/tunnel-client-v0.0.23-linux-arm64.zip /client.zip
FROM archive-${TARGETARCH} AS archive

FROM python:3.13-slim-bookworm AS release
COPY --from=archive /client.zip /client.zip
RUN python -c "import zipfile; zipfile.ZipFile('/client.zip').extract('tunnel-client','/bin')" \
 && chmod 0555 /bin/tunnel-client

FROM python:3.13-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=/app/runtime
COPY --from=build /app/runtime /app/runtime
COPY --from=release /bin/tunnel-client /usr/local/bin/tunnel-client
COPY infra/tunnel_worker.py /app/
USER 10001:10001
CMD ["python", "/app/tunnel_worker.py"]
