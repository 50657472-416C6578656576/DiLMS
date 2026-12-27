FROM python:3.13-slim-bookworm AS dependencies
COPY --from=ghcr.io/astral-sh/uv:0.13.7 /uv /usr/local/bin/uv
WORKDIR /app
COPY v2/pyproject.toml v2/uv.lock ./
ENV UV_PYTHON_DOWNLOADS=never UV_CONCURRENT_INSTALLS=2 UV_CONCURRENT_DOWNLOADS=2
RUN uv sync --frozen --no-dev --no-install-project --no-cache

FROM python:3.13-slim-bookworm
ENV PATH="/app/.venv/bin:$PATH" PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY --from=dependencies /app/.venv /app/.venv
COPY v2/backend/ /app/v2/backend/
COPY apps/backend/studio/wikdict.zip /app/wikdict.zip
RUN install -d -o 10001 -g 10001 -m 0700 /app/v2/.runtime
WORKDIR /app/v2/backend
USER 10001:10001
CMD ["uvicorn", "config.asgi:application", "--host", "0.0.0.0", "--port", "8011", "--lifespan", "off", "--no-access-log", "--no-proxy-headers"]
