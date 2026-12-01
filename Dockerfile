FROM node:22.23.5-alpine3.24 AS base
WORKDIR /app
ENV npm_config_update_notifier=false npm_config_fund=false

FROM base AS lockfile-generate
COPY package.json ./
RUN npm install --package-lock-only --ignore-scripts

FROM scratch AS lockfile
COPY --from=lockfile-generate /app/package-lock.json /

FROM base AS dependencies
COPY package.json package-lock.json ./
RUN npm ci

FROM dependencies AS sources
COPY tsconfig.json tsconfig.build.json vitest.config.mts ./
COPY config ./config
COPY src ./src

FROM sources AS test
COPY test ./test
COPY openapi ./openapi
RUN npm run typecheck && npm test

FROM sources AS build
RUN npm run build

FROM base AS production-dependencies
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=production-dependencies /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY config ./config
COPY package.json LICENSE ./
USER node
EXPOSE 8202
CMD ["node", "dist/main.js"]
