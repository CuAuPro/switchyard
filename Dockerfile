FROM node:22-alpine AS frontend-build
WORKDIR /app/frontend

COPY frontend/package.json frontend/pnpm-lock.yaml ./
RUN corepack enable && pnpm install --frozen-lockfile

COPY frontend/ ./
RUN pnpm run build

FROM node:22-alpine AS backend-build
WORKDIR /app/backend

COPY backend/package.json backend/pnpm-lock.yaml ./
# Prisma's postinstall generates the client, so its schema must be available
# before installing dependencies.
COPY backend/prisma ./prisma
RUN corepack enable && pnpm install --frozen-lockfile

COPY backend/ ./
RUN pnpm exec prisma generate
RUN pnpm run build
RUN pnpm prune --prod

FROM node:22-alpine
WORKDIR /app

RUN apk add --no-cache docker-cli
RUN corepack enable

COPY --from=backend-build /app/backend/package.json ./package.json
COPY --from=backend-build /app/backend/pnpm-lock.yaml ./pnpm-lock.yaml
COPY --from=backend-build /app/backend/node_modules ./node_modules
COPY --from=backend-build /app/backend/dist ./dist
COPY --from=backend-build /app/backend/prisma ./prisma
COPY --from=frontend-build /app/frontend/dist/frontend/browser ./public

ENV NODE_ENV=production
EXPOSE 4201

CMD ["node", "dist/server.js"]
