FROM node:24-alpine
WORKDIR /stallion
COPY package.json LICENSE ./
COPY src ./src
COPY app ./app
RUN mkdir /data && chown node /data
USER node
ENV STALLION_DATA=/data PORT=3000 NODE_ENV=production
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1
CMD ["node", "app/server.js"]
