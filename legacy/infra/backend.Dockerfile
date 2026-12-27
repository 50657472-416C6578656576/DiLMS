FROM python:3.13-slim-bookworm AS dependencies
COPY --from=ghcr.io/astral-sh/uv:0.13.7 /uv /usr/local/bin/uv
WORKDIR /app
COPY pyproject.toml uv.lock ./
ENV UV_PYTHON_DOWNLOADS=never UV_CONCURRENT_INSTALLS=2 UV_CONCURRENT_DOWNLOADS=3
RUN uv sync --frozen --no-dev --no-install-project --no-cache

FROM python:3.13-slim-bookworm
ENV PATH="/app/.venv/bin:$PATH" PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
RUN groupadd -g 10001 dilms && useradd --no-create-home --uid 10001 --gid 10001 dilms \
 && install -d -m 0700 -o dilms -g dilms /app/media
COPY --from=dependencies /app/.venv /app/.venv
COPY --chown=10001:10001 apps/backend/ /app/apps/backend/
WORKDIR /app/apps/backend
USER 10001:10001
EXPOSE 8000
CMD ["sh", "-ec", "python manage.py migrate --noinput && exec uvicorn config.asgi:application --host 0.0.0.0 --port 8000 --no-access-log --no-proxy-headers --lifespan off"]
