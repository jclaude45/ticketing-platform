# =============================================================================
# Stage 1: Builder — compiles TypeScript, generates Prisma client
# =============================================================================
FROM node:24-alpine AS builder

WORKDIR /app

RUN apk add --no-cache python3 make g++

COPY package*.json ./
COPY prisma ./prisma/

RUN npm ci

COPY . .

RUN npx prisma generate && npm run build && npx tsc -p tsconfig.scripts.json

# The deploy stops here if a test fails: the running version stays in place
RUN npx jest --ci

# =============================================================================
# Stage 2: Production deps — installs only prod deps with build tools,
#           kept as a separate stage so the final image stays clean
# =============================================================================
FROM node:24-alpine AS prod-deps

WORKDIR /app

RUN apk add --no-cache python3 make g++

COPY package*.json ./
COPY prisma ./prisma/

RUN npm install --omit=dev --ignore-scripts && \
    npx prisma generate && \
    npm cache clean --force

# =============================================================================
# Stage 3: Development
# =============================================================================
FROM node:24-alpine AS development

WORKDIR /app

RUN apk add --no-cache python3 make g++ curl

COPY package*.json ./
COPY prisma ./prisma/

RUN npm ci

RUN npx prisma generate

COPY . .

RUN addgroup -g 1001 -S nodejs && \
    adduser -S nestjs -u 1001 -G nodejs

RUN mkdir -p /app/keys && chown nestjs:nodejs /app/keys

USER nestjs

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3 \
  CMD wget --quiet --tries=1 --spider http://localhost:3001/api/v1/health || exit 1

CMD ["npm", "run", "start:dev"]

# =============================================================================
# Stage 4: Production — no build tools, minimal attack surface
# =============================================================================
FROM node:24-alpine AS production

WORKDIR /app

# The npm bundled with the base image ships a vulnerable tar (CVE-2026-59873);
# npm stays in the image because the deploy runs `npx prisma migrate deploy` in it.
# npm 10.9.9 still bundles cross-spawn 7.0.6 (CVE-2026-137199, fixed in 7.1.0, after the last
# npm release): its copies are replaced by 7.1.2, same dependencies and API
RUN apk add --no-cache curl dumb-init openssl && \
    npm install -g npm@10.9.9 && \
    cd /tmp && npm pack cross-spawn@7.1.2 --silent && \
    for d in $(find /usr/local/lib/node_modules/npm -type d -path '*/node_modules/cross-spawn'); do \
      rm -rf "$d" && mkdir "$d" && tar -xzf /tmp/cross-spawn-7.1.2.tgz -C "$d" --strip-components=1; \
    done && \
    rm /tmp/cross-spawn-7.1.2.tgz && \
    npm cache clean --force && \
    cd /app

COPY package*.json ./
COPY prisma ./prisma/

# Pull pre-built deps and compiled output from earlier stages
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist

RUN addgroup -g 1001 -S nodejs && \
    adduser -S nestjs -u 1001 -G nodejs

# /app/private: runners' medical certificates and proofs, never served (backend_private volume)
RUN mkdir -p /app/keys /app/private && \
    chown -R nestjs:nodejs /app

USER nestjs

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3 \
  CMD wget --quiet --tries=1 --spider http://localhost:3001/api/v1/health || exit 1

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "dist/main.js"]
