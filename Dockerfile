# syntax=docker/dockerfile:1
# Multi-stage build for Lantern Edge — builds frontend + runs Express server.
FROM node:20-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json vite.config.ts index.html ./
COPY src ./src
COPY server ./server
COPY test ./test
COPY public ./public
RUN npm run build

FROM node:20-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY server ./server
COPY src/core ./src/core
USER node
EXPOSE 8787
CMD ["npx", "tsx", "server/index.ts"]
