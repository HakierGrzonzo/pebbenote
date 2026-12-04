FROM python:3.15 AS base
ENV PYTHONDONTWRITEBYTECODE 1
ENV PYTHONUNBUFFERED 1
EXPOSE 80

RUN python3 -m pip install poetry
WORKDIR /app
COPY ./poetry.lock ./pyproject.toml ./
RUN poetry config virtualenvs.in-project true --local
RUN poetry install --no-root
COPY . .
ENTRYPOINT poetry run uvicorn pebbenote:app --host 0.0.0.0 --port 80 --no-access-log --proxy-headers

# The web frontend, from the `fe` build context (fe/ in the compose files)
FROM node:24 AS fe-build
WORKDIR /fe
COPY --from=fe ./package.json ./package-lock.json ./
RUN npm ci
COPY --from=fe . .
RUN npm run build-only

# The backend serving the frontend too
FROM base AS prod
COPY --from=fe-build /fe/dist /app/static
ENV STATIC_DIR=/app/static
