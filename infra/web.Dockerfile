FROM node:22-alpine AS build
WORKDIR /ui
COPY apps/frontend/package*.json ./
RUN npm ci --no-fund --no-audit
COPY apps/frontend/ ./
RUN npm run build

FROM nginx:stable-alpine
COPY --from=build /ui/dist/ /usr/share/nginx/html/
COPY infra/nginx/ /opt/dilms/
ENTRYPOINT ["/bin/sh", "/opt/dilms/serve.sh"]
