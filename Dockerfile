# One image, three commands:
#   API        node dist/main.js           (default)
#   worker     node dist/worker.js
#   migrations node dist/database/migrate.js
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

FROM deps AS build
COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev --ignore-scripts

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./
COPY --chown=node:node drizzle ./drizzle
USER node
EXPOSE 3000
# Node runs as PID 1. Nest's shutdown hooks register SIGTERM handlers, so a deploy lets the
# worker finish running attempts and the API drain requests before exit.
CMD ["node", "dist/main.js"]
