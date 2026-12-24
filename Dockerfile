FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json bun.lock* package-lock.json* ./
RUN npm install --omit=dev && npm install tsx

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV SERVE_STATIC=true
ENV PORT=3000
ENV DATA_DIR=/data

VOLUME ["/data"]
EXPOSE 3000

CMD ["node", "--import", "tsx", "server.ts"]
