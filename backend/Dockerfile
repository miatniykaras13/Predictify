FROM node:24.22.3@sha256:49f7adaf9f1574bc45c20ea317139b39a59d7e758d0e93745e112fd85cb42623 AS base
WORKDIR /app
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma/ ./prisma/

FROM base AS development
RUN npm ci
COPY tsconfig.json ./
COPY src/ ./src/
COPY test/ ./test/

FROM development AS build
RUN npm run build && npm prune --omit=dev --ignore-scripts

FROM base AS runtime
COPY --from=build /app/node_modules ./node_modules/
COPY --from=build /app/dist ./dist/
CMD ["node", "dist/src/server.js"]
