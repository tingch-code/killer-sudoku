FROM nginx:1.27-alpine

# The game is fully static; no runtime service or API is required.
COPY index.html styles.css app.js engine.js data.js /usr/share/nginx/html/

EXPOSE 80
