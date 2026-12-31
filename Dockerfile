# Build the web page
FROM node:24-slim AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Run the server
FROM python:3.14-slim
COPY --from=ghcr.io/astral-sh/uv:0.12 /uv /usr/local/bin/uv
ENV PYTHONUNBUFFERED=1 UV_PYTHON_DOWNLOADS=never
WORKDIR /app/backend
COPY backend/ ./
RUN uv sync --locked --no-dev
WORKDIR /app
COPY scripts/initialize.py scripts/starter.json ./scripts/
COPY frontend/index.html frontend/package-lock.json frontend/vite.config.ts ./frontend/
COPY frontend/src ./frontend/src
COPY frontend/public ./frontend/public
COPY --from=web /web/dist ./frontend/dist
# mark the page as current, so startup doesn't try to rebuild it (there is no npm here)
RUN backend/.venv/bin/python -c "from backend import cli, config; (config.FRONTEND_DIST / '.source-hash').write_text(cli._source_hash())"
RUN mkdir data && chown 1000:1000 data
USER 1000:1000
EXPOSE 8000
# initialize.py does nothing if the database already exists
CMD ["sh", "-c", "backend/.venv/bin/python scripts/initialize.py && exec backend/.venv/bin/sonar"]
