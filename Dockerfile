FROM node:22-slim
WORKDIR /app
COPY . .
ENV DATA_DIR=/data PORT=8080
RUN mkdir /data && chown node /data
USER node
VOLUME /data
EXPOSE 8080
CMD ["node", "server.js"]
