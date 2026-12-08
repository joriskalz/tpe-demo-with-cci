FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig*.json index.html redirect.html vite.config.ts ./
COPY server server
COPY client client
COPY architektur architektur
COPY public public
ARG VITE_SERVICE_NUMBER
ARG VITE_FEEDBACK_URL
RUN npm run build && npm prune --omit=dev
FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8080
COPY --from=build --chown=node:node /app/package*.json ./
COPY --from=build --chown=node:node /app/build ./build
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node tests/voice ./tests/voice
COPY --from=build --chown=node:node /app/node_modules ./node_modules
USER node
EXPOSE 8080
CMD ["node","build/server/main.js"]
