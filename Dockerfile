# Multi-stage production Dockerfile for Twiggy API & MCP server
# Non-root execution, minimal runtime image, zero secrets baked in.

FROM node:22.14.0-alpine3.21 AS builder
WORKDIR /app

COPY package.json package-lock.json tsconfig.json tsconfig.build.json ./
COPY apps/api/package.json apps/api/
COPY apps/mcp-server/package.json apps/mcp-server/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY packages/database/package.json packages/database/
COPY packages/agent/package.json packages/agent/

RUN npm ci

COPY apps/ apps/
COPY packages/ packages/
COPY scripts/ scripts/
COPY dataset/ dataset/

RUN npm run build && npm prune --omit=dev

FROM node:22.14.0-alpine3.21 AS runner
ENV NODE_ENV=production
WORKDIR /app

COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/package.json ./package.json
COPY --from=builder --chown=node:node /app/dist ./dist
COPY --from=builder --chown=node:node /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder --chown=node:node /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=builder --chown=node:node /app/packages/database/dist ./packages/database/dist
COPY --from=builder --chown=node:node /app/packages/database/package.json ./packages/database/package.json
COPY --from=builder --chown=node:node /app/packages/agent/dist ./packages/agent/dist
COPY --from=builder --chown=node:node /app/packages/agent/package.json ./packages/agent/package.json
COPY --from=builder --chown=node:node /app/packages/database/migrations ./packages/database/migrations
COPY --from=builder --chown=node:node /app/apps/web/public ./apps/web/public
COPY --from=builder --chown=node:node /app/dataset ./dataset

USER node
EXPOSE 4000 4001

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.API_PORT || 4000) + '/ready').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/apps/api/src/index.js"]
