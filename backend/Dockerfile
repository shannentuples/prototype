# Force Node 22 on Railway (Nixpacks/Railpack was staying on Node 18).
FROM node:22-bookworm-slim

WORKDIR /app

# Copy manifests first for better layer caching.
COPY package.json ./
# Prefer lockfile when present (copied from repo root context if configured).
COPY package-lock.json* ./

RUN npm install

COPY tsconfig.json ./
COPY src ./src

RUN npm run build

ENV NODE_ENV=production
EXPOSE 8080

CMD ["npm", "start"]
