FROM node:22-alpine AS frontend-build
WORKDIR /app/frontend

COPY frontend/package.json frontend/pnpm-lock.yaml ./
RUN corepack enable && pnpm install --frozen-lockfile

COPY frontend/ ./
RUN pnpm run build

FROM node:22-alpine AS backend-build
WORKDIR /app/backend

RUN apk add --no-cache python3 make g++
COPY backend/package.json backend/pnpm-lock.yaml backend/pnpm-workspace.yaml ./
RUN corepack enable && pnpm install --frozen-lockfile

COPY backend/ ./
RUN pnpm run build
RUN pnpm prune --prod

FROM node:22-alpine
WORKDIR /app

RUN apk add --no-cache docker-cli docker-cli-compose

COPY --from=backend-build /app/backend/package.json ./package.json
COPY --from=backend-build /app/backend/node_modules ./node_modules
COPY --from=backend-build /app/backend/dist ./dist
COPY --from=backend-build /app/backend/migrations ./migrations
COPY --from=frontend-build /app/frontend/dist/frontend/browser ./public

ENV NODE_ENV=production
EXPOSE 4201

CMD ["node", "dist/server.js"]
