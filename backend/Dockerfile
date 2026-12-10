# Force Node 22 on Railway (Nixpacks/Railpack was staying on Node 18).
FROM node:22-bookworm-slim

WORKDIR /app

# Copy manifests first for better layer caching.
COPY package.json ./
RUN npm install

COPY tsconfig.json ./
COPY src ./src
# Seed JSON must ship with the image (store loads ../data/seed.json from dist/).
COPY data ./data

RUN npm run build

ENV NODE_ENV=production
EXPOSE 8080

CMD ["npm", "start"]
