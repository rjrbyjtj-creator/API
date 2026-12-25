FROM node:22-bookworm-slim AS build
WORKDIR /workspace
COPY opencomputer-engine-source.tar.gz /tmp/opencomputer-engine-source.tar.gz
RUN tar -xzf /tmp/opencomputer-engine-source.tar.gz -C /workspace && rm /tmp/opencomputer-engine-source.tar.gz
WORKDIR /workspace/backend
RUN npm install && npm run build

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /workspace/backend/package.json ./package.json
RUN npm install --omit=dev && npm cache clean --force
COPY --from=build /workspace/backend/dist ./dist
EXPOSE 10000
CMD ["node", "dist/server.js"]
