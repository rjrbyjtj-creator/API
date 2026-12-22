FROM node:22-bookworm-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv python3-pip ca-certificates git \
    && rm -rf /var/lib/apt/lists/* \
    && python3 -m venv /opt/kaggle \
    && /opt/kaggle/bin/pip install --no-cache-dir --upgrade pip kaggle
WORKDIR /app
COPY package.json ./
RUN npm install --include=dev
COPY tsconfig.json ./
COPY src ./src
COPY kaggle ./kaggle
RUN npm run build && npm prune --omit=dev
ENV NODE_ENV=production PATH="/opt/kaggle/bin:${PATH}" KAGGLE_DIR=/app/kaggle
EXPOSE 10000
CMD ["npm", "start"]
