# Dashboard
FROM node:26-slim AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# API, webhooks, worker and the built dashboard
FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
WORKDIR /srv
COPY backend/requirements.txt backend/requirements.txt
RUN pip install -r backend/requirements.txt
COPY backend/alembic.ini backend/alembic.ini
COPY backend/migrations backend/migrations
COPY backend/app backend/app
COPY scripts/start.sh scripts/start.sh
COPY --from=web /web/dist frontend/dist
RUN useradd --system --uid 10001 --no-create-home victorflow
USER 10001
EXPOSE 8000
CMD ["sh", "scripts/start.sh"]
