FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
ENV NODE_ENV=production
EXPOSE 4000
HEALTHCHECK CMD wget -qO- http://localhost:${PORT:-4000}/healthz || exit 1
CMD ["node", "index.js"]
