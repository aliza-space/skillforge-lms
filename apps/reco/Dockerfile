# syntax=docker/dockerfile:1

FROM python:3.12-slim-bookworm AS base

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app

# Test & QA stage (includes ruff, mypy, pytest, httpx; build with --target dev)
FROM base AS dev

COPY requirements.txt requirements-dev.txt ./
RUN pip install --upgrade pip==24.3.1 \
    && pip install -r requirements-dev.txt

COPY pyproject.toml ./
COPY app ./app
COPY tests ./tests

# Production runtime image (default final stage, non-root user)
FROM base AS runtime

COPY requirements.txt .
RUN pip install --upgrade pip==24.3.1 \
    && pip install -r requirements.txt

COPY app ./app

RUN groupadd --system appgroup \
    && useradd --system --gid appgroup --create-home appuser \
    && chown -R appuser:appgroup /app

USER appuser

EXPOSE 8000

HEALTHCHECK --interval=10s --timeout=5s --start-period=15s --retries=5 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=3)"

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-server-header"]
