FROM nginx:stable-alpine
COPY frontend/dist/ /usr/share/nginx/html/
COPY deploy/http.template deploy/serve.sh deploy/https.template /opt/dilms/
ENTRYPOINT ["/bin/sh", "/opt/dilms/serve.sh"]
