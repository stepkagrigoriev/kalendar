FROM nginx:1.27-alpine
COPY src/Kalendar.Frontend/nginx.conf /etc/nginx/conf.d/default.conf
COPY src/Kalendar.Frontend/index.html src/Kalendar.Frontend/style.css src/Kalendar.Frontend/app.js /usr/share/nginx/html/
HEALTHCHECK --interval=10s --timeout=5s --retries=6 CMD ["wget", "--spider", "-q", "http://127.0.0.1:80/health"]
