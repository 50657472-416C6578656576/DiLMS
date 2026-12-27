FROM nginx:stable-alpine
COPY v2/frontend/dist/ /usr/share/nginx/html/
COPY infra/nginx/http.template infra/nginx/serve.sh v2/deploy/https.template /opt/dilms/
ENTRYPOINT ["/bin/sh", "/opt/dilms/serve.sh"]
