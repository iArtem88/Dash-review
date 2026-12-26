FROM node:22-alpine
WORKDIR /app/web
COPY --chmod=0444 web/library.html web/library.css web/library.js web/history.js ./
WORKDIR /app/src
COPY --chmod=0444 src/server.mjs ./server.mjs
ENV HOST=0.0.0.0 PORT=4173 DASH_REVIEW_CONTAINER=1
USER node
CMD ["node", "server.mjs", "/library"]
