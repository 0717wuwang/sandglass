FROM node:22-alpine
WORKDIR /app
COPY server.mjs ./server.mjs
ENV RELAY_HOST=0.0.0.0
ENV RELAY_PORT=8787
ENV RELAY_DATA_DIR=/data
VOLUME ["/data"]
EXPOSE 8787
CMD ["node", "server.mjs"]
