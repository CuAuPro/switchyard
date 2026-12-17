FROM node:22-alpine AS build
WORKDIR /app
RUN corepack enable
ENV PNPM_AUTO_INSTALL_PEERS=false
RUN apk add --no-cache python3 make g++
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY tsconfig*.json ./
COPY src ./src
COPY migrations ./migrations
RUN pnpm run build
RUN pnpm prune --prod

FROM node:22-alpine
WORKDIR /app
RUN apk add --no-cache docker-cli docker-cli-compose
COPY --from=build /app/package.json ./
COPY --from=build /app/migrations ./migrations
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
ENV NODE_ENV=production
ENV ENABLE_API_DOCS=false
CMD ["node", "dist/server.js"]
