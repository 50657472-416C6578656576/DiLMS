FROM node:22-alpine
WORKDIR /app
COPY v2/mcp/package*.json ./
RUN npm ci --omit=dev --ignore-scripts --no-fund --no-audit
COPY v2/mcp/*.mjs ./
USER node
CMD ["node", "server.mjs"]
