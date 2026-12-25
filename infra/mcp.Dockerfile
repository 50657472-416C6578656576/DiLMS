FROM node:22-alpine
WORKDIR /app
COPY --chown=node:node apps/mcp/package*.json ./
RUN npm ci --omit=dev --ignore-scripts --no-fund --no-audit
COPY --chown=node:node apps/mcp/*.mjs ./
USER node
CMD ["node", "server.mjs"]
