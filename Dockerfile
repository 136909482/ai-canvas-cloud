ARG CONTAINER_REGISTRY=docker.io

FROM ${CONTAINER_REGISTRY}/library/node:24.13.0-alpine3.22 AS manifests
ARG NPM_CONFIG_REGISTRY=https://registry.npmjs.org
ENV NPM_CONFIG_REGISTRY=${NPM_CONFIG_REGISTRY}
WORKDIR /app
RUN --mount=type=cache,target=/root/.npm npm install --global npm@11.16.0 --prefer-offline --no-audit --no-fund
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/admin-api/package.json apps/admin-api/package.json
COPY apps/admin-web/package.json apps/admin-web/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/project-graph/package.json packages/project-graph/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY server/package.json server/package.json
FROM manifests AS workspace
RUN --mount=type=cache,target=/root/.npm npm ci --no-fund --prefer-offline --no-audit

FROM ${CONTAINER_REGISTRY}/minio/mc:RELEASE.2025-04-16T18-13-26Z AS minio-client

FROM workspace AS shared-build
COPY tsconfig*.json ./
COPY packages packages
RUN node node_modules/typescript/bin/tsc -b packages/shared packages/contracts packages/project-graph

FROM shared-build AS web-build
COPY apps/web apps/web
COPY scripts/check-web-entry-bundle.mjs scripts/
RUN npm run build -w @ai-canvas-cloud/web

FROM shared-build AS admin-web-build
COPY apps/admin-web apps/admin-web
COPY apps/web/public apps/web/public
RUN npm run build -w @ai-canvas-cloud/admin-web

FROM shared-build AS build
COPY apps/api apps/api
COPY apps/admin-api apps/admin-api
COPY server server
COPY scripts/build-workspaces.mjs scripts/generate-*-openapi.mjs scripts/
RUN node scripts/build-workspaces.mjs backend
COPY scripts scripts

FROM manifests AS production-dependencies
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --no-fund --prefer-offline --no-audit

FROM ${CONTAINER_REGISTRY}/library/node:24.13.0-alpine3.22 AS api
ENV NODE_ENV=production
WORKDIR /app
COPY --from=production-dependencies --chown=node:node /app/node_modules ./node_modules
COPY --from=production-dependencies --chown=node:node /app/server/node_modules ./server/node_modules
COPY --from=build --chown=node:node /app/package.json /app/package-lock.json ./
COPY --from=build --chown=node:node /app/apps/api/package.json apps/api/package.json
COPY --from=build --chown=node:node /app/apps/api/dist apps/api/dist
COPY --from=build --chown=node:node /app/packages/contracts/package.json packages/contracts/package.json
COPY --from=build --chown=node:node /app/packages/contracts/dist packages/contracts/dist
COPY --from=build --chown=node:node /app/packages/shared/package.json packages/shared/package.json
COPY --from=build --chown=node:node /app/packages/shared/dist packages/shared/dist
COPY --from=build --chown=node:node /app/server/package.json server/package.json
COPY --from=build --chown=node:node /app/server/dist server/dist
USER node
EXPOSE 8787
CMD ["node", "apps/api/dist/index.js"]

FROM ${CONTAINER_REGISTRY}/library/node:24.13.0-alpine3.22 AS admin-api
ENV NODE_ENV=production
WORKDIR /app
COPY --from=production-dependencies --chown=node:node /app/node_modules ./node_modules
COPY --from=production-dependencies --chown=node:node /app/server/node_modules ./server/node_modules
COPY --from=build --chown=node:node /app/package.json /app/package-lock.json ./
COPY --from=build --chown=node:node /app/apps/admin-api/package.json apps/admin-api/package.json
COPY --from=build --chown=node:node /app/apps/admin-api/dist apps/admin-api/dist
COPY --from=build --chown=node:node /app/packages/contracts/package.json packages/contracts/package.json
COPY --from=build --chown=node:node /app/packages/contracts/dist packages/contracts/dist
COPY --from=build --chown=node:node /app/packages/shared/package.json packages/shared/package.json
COPY --from=build --chown=node:node /app/packages/shared/dist packages/shared/dist
COPY --from=build --chown=node:node /app/server/package.json server/package.json
COPY --from=build --chown=node:node /app/server/dist server/dist
USER node
EXPOSE 8788
CMD ["node", "apps/admin-api/dist/index.js"]

FROM ${CONTAINER_REGISTRY}/library/node:24.13.0-alpine3.22 AS single-host-app
ENV NODE_ENV=production
WORKDIR /app
COPY --from=production-dependencies --chown=node:node /app/node_modules ./node_modules
COPY --from=production-dependencies --chown=node:node /app/server/node_modules ./server/node_modules
COPY --from=build --chown=node:node /app/package.json /app/package-lock.json ./
COPY --from=build --chown=node:node /app/apps/api/package.json apps/api/package.json
COPY --from=build --chown=node:node /app/apps/api/dist apps/api/dist
COPY --from=build --chown=node:node /app/apps/admin-api/package.json apps/admin-api/package.json
COPY --from=build --chown=node:node /app/apps/admin-api/dist apps/admin-api/dist
COPY --from=web-build --chown=node:node /app/apps/web/dist apps/web/dist
COPY --from=admin-web-build --chown=node:node /app/apps/admin-web/dist apps/admin-web/dist
COPY --from=build --chown=node:node /app/packages/contracts/package.json packages/contracts/package.json
COPY --from=build --chown=node:node /app/packages/contracts/dist packages/contracts/dist
COPY --from=build --chown=node:node /app/packages/shared/package.json packages/shared/package.json
COPY --from=build --chown=node:node /app/packages/shared/dist packages/shared/dist
COPY --from=build --chown=node:node /app/server/package.json server/package.json
COPY --from=build --chown=node:node /app/server/dist server/dist
COPY --from=build --chown=node:node /app/server/db/migrations server/db/migrations
COPY --from=build --chown=node:node /app/scripts scripts
COPY Dockerfile /app/Dockerfile
COPY infra/deploy/single-host/release_manager.py infra/deploy/single-host/*.sh infra/deploy/single-host/docker-compose.yml /app/host-protocol/
RUN node -e "import('./server/dist/modules/admin/postgresAdminService.js')"
ARG RELEASE_SHA=local
ARG RELEASE_TIME=local
ARG RELEASE_NOTE
RUN node scripts/release-manifest.mjs write
USER node
EXPOSE 8080
EXPOSE 8081
CMD ["node", "apps/api/dist/index.js"]

FROM ${CONTAINER_REGISTRY}/library/node:24.13.0-alpine3.22 AS migrate
ENV NODE_ENV=production
WORKDIR /app
COPY --from=production-dependencies --chown=node:node /app/node_modules ./node_modules
COPY --from=production-dependencies --chown=node:node /app/server/node_modules ./server/node_modules
COPY --from=build --chown=node:node /app/package.json /app/package-lock.json ./
COPY --from=build --chown=node:node /app/packages/shared/package.json packages/shared/package.json
COPY --from=build --chown=node:node /app/packages/shared/dist packages/shared/dist
COPY --from=build --chown=node:node /app/server/package.json server/package.json
COPY --from=build --chown=node:node /app/server/dist server/dist
COPY --from=build --chown=node:node /app/server/db/migrations server/db/migrations
COPY --from=build --chown=node:node /app/scripts/apply-migrations.mjs scripts/apply-migrations.mjs
COPY --from=build --chown=node:node /app/scripts/check-schema-release.mjs scripts/check-schema-release.mjs
COPY --from=build --chown=node:node /app/scripts/check-deployment-config.mjs scripts/check-deployment-config.mjs
USER node
CMD ["node", "scripts/apply-migrations.mjs"]

FROM ${CONTAINER_REGISTRY}/library/node:24.13.0-alpine3.22 AS operations
ENV NODE_ENV=production
WORKDIR /app
RUN apk add --no-cache postgresql17-client
COPY --from=minio-client /usr/bin/mc /usr/local/bin/mc
COPY --from=production-dependencies --chown=node:node /app/node_modules ./node_modules
COPY --from=production-dependencies --chown=node:node /app/server/node_modules ./server/node_modules
COPY --from=build --chown=node:node /app/package.json /app/package-lock.json ./
COPY --from=build --chown=node:node /app/packages/shared/package.json packages/shared/package.json
COPY --from=build --chown=node:node /app/packages/shared/dist packages/shared/dist
COPY --from=build --chown=node:node /app/server/package.json server/package.json
COPY --from=build --chown=node:node /app/server/dist server/dist
COPY --from=build --chown=node:node /app/server/db/migrations server/db/migrations
COPY --from=build --chown=node:node /app/scripts scripts
RUN mkdir -p /backups && chown node:node /backups
USER node
VOLUME ["/backups"]
CMD ["node", "scripts/create-staging-backup.mjs"]

FROM workspace AS release
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /app/package.json /app/package-lock.json ./
COPY --from=build --chown=node:node /app/apps/admin-api/package.json apps/admin-api/package.json
COPY --from=build --chown=node:node /app/apps/admin-api/src/config.ts apps/admin-api/src/config.ts
COPY --from=build --chown=node:node /app/packages/contracts/package.json packages/contracts/package.json
COPY --from=build --chown=node:node /app/packages/contracts/dist packages/contracts/dist
COPY --from=build --chown=node:node /app/packages/shared/package.json packages/shared/package.json
COPY --from=build --chown=node:node /app/packages/shared/dist packages/shared/dist
COPY --from=build --chown=node:node /app/server/package.json server/package.json
COPY --from=build --chown=node:node /app/server/dist server/dist
COPY --from=build --chown=node:node /app/server/db/migrations server/db/migrations
COPY --from=build --chown=node:node /app/scripts scripts
USER node
CMD ["node", "scripts/check-deployment-config.mjs"]

FROM ${CONTAINER_REGISTRY}/nginxinc/nginx-unprivileged:1.29.1-alpine AS web
COPY --from=web-build /app/apps/web/dist /usr/share/nginx/html
COPY infra/deploy/staging/web.nginx.conf /etc/nginx/templates/default.conf.template
EXPOSE 8080

FROM ${CONTAINER_REGISTRY}/nginxinc/nginx-unprivileged:1.29.1-alpine AS admin-web
COPY --from=admin-web-build /app/apps/admin-web/dist /usr/share/nginx/html
COPY infra/deploy/production/admin.nginx.conf /etc/nginx/templates/default.conf.template
EXPOSE 8080
