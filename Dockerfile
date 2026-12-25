FROM node:22-bookworm-slim AS build
WORKDIR /workspace
COPY opencomputer-engine-source.tar.gz /tmp/opencomputer-engine-source.tar.gz
RUN tar -xzf /tmp/opencomputer-engine-source.tar.gz -C /workspace && rm /tmp/opencomputer-engine-source.tar.gz
COPY backend-live.ts /workspace/backend/src/live.ts
COPY patch-server.mjs /tmp/patch-server.mjs
RUN node /tmp/patch-server.mjs
WORKDIR /workspace/backend
RUN npm install --save @google/genai@^3.7.0 --no-audit --no-fund && npm run build

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /workspace/backend/package.json ./package.json
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /workspace/backend/dist ./dist
EXPOSE 10000
CMD ["node", "dist/server.js"]
