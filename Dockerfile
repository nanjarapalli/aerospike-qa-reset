# ── Stage 1: Build ─────────────────────────────────────────────────────────────
FROM node:24-alpine AS builder

# Native addon build dependencies for the aerospike client
RUN apk add --no-cache \
    python3 \
    make \
    g++ \
    gcc \
    git \
    autoconf \
    automake \
    libtool \
    openssl-dev \
    zlib-dev \
    linux-headers

WORKDIR /app

# Install dependencies (separate layer for cache)
COPY package*.json ./
RUN npm ci --ignore-scripts=false

# Copy source and build TypeScript
COPY tsconfig.json ./
COPY server/ ./server/
COPY scripts/ ./scripts/

RUN npm run build

# ── Stage 2: Runtime ───────────────────────────────────────────────────────────
FROM node:24-alpine

# Runtime libraries needed by the aerospike native module
RUN apk add --no-cache openssl libstdc++ libgcc

WORKDIR /app

# Copy built artifacts and production node_modules
COPY --from=builder /app/dist               ./dist
COPY --from=builder /app/node_modules       ./node_modules
COPY --from=builder /app/package.json       ./package.json

# Copy static assets and configs
COPY config/     ./config/
COPY web/        ./web/
COPY datasets/   ./datasets/
COPY backup/     ./backup/
COPY state/      ./state/

# Create writable directories
RUN mkdir -p logs state backup

# Non-root user for security
RUN addgroup -S qauser && adduser -S qauser -G qauser \
 && chown -R qauser:qauser /app
USER qauser

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=10s --start-period=15s --retries=3 \
  CMD wget -qO- http://localhost:3000/health || exit 1

CMD ["npm", "run", "start"]
