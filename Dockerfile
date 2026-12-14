# CampusHub production image (Lab 12): one Node.js process serves the compiled
# React client at / and the API at /api/v1. Configuration and secrets
# (MONGODB_URI, JWT_SECRET, ...) are supplied when the container starts; none
# are build arguments or stored in a layer. See .env.example.

# Compile the backend: src/ -> dist/
FROM node:24-alpine AS backend
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY tsconfig.json ./
COPY shared ./shared
COPY src ./src
RUN npm run build

# Compile the client: client/src/ -> client/dist/
FROM node:24-alpine AS client
WORKDIR /app/client
COPY client/package.json client/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY shared /app/shared
COPY client ./
RUN npm run build

# Production dependencies only
FROM node:24-alpine AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:24-alpine
ENV NODE_ENV=production FRONTEND_DIR=/app/client/dist
WORKDIR /app
# Files stay owned by root, so the app cannot modify its own code.
COPY package.json ./
COPY --from=dependencies /app/node_modules ./node_modules
COPY --from=backend /app/dist ./dist
COPY --from=client /app/client/dist ./client/dist
USER node
# Documentation only: the server listens on $PORT (default 3000).
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --start-interval=2s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT:-3000}/api/v1/health" || exit 1
# Exec form: node is PID 1 and receives SIGTERM (src/server.ts shuts down).
CMD ["node", "dist/server.js"]
