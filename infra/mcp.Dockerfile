FROM node:22-alpine
WORKDIR /app
COPY apps/mcp/package*.json ./
RUN npm ci --omit=dev --ignore-scripts --no-fund --no-audit
COPY apps/mcp/*.mjs ./
USER node
CMD ["node", "server.mjs"]
