FROM nginx:stable-alpine
COPY apps/frontend/dist/ /usr/share/nginx/html/
COPY infra/nginx/ /opt/dilms/
ENTRYPOINT ["/bin/sh", "/opt/dilms/serve.sh"]
