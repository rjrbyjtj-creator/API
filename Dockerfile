FROM node:22-bookworm-slim AS build
WORKDIR /workspace
COPY opencomputer-engine-source.tar.gz /tmp/opencomputer-engine-source.tar.gz
RUN tar -xzf /tmp/opencomputer-engine-source.tar.gz -C /workspace \
 && rm /tmp/opencomputer-engine-source.tar.gz \
 && echo "=== ENGINE FILES ===" \
 && find /workspace -maxdepth 4 -type f -not -path '*/node_modules/*' -printf '%p (%s bytes)\n' | sort \
 && echo "=== BACKEND PACKAGE ===" \
 && cat /workspace/backend/package.json \
 && echo "=== BACKEND SOURCE HEADERS ===" \
 && for f in $(find /workspace/backend -maxdepth 3 -type f \( -name '*.ts' -o -name '*.js' \) | sort); do echo "=== $f ==="; sed -n '1,220p' "$f"; done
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
