# =============================================================================
# Stage 1: Dependencies
# =============================================================================
FROM node:24-alpine AS deps

WORKDIR /app

# Install libc6-compat for compatibility
RUN apk add --no-cache libc6-compat

# Copy package files
COPY package*.json ./

# Install dependencies
RUN npm ci

# =============================================================================
# Stage 2: Development
# =============================================================================
FROM node:24-alpine AS development

WORKDIR /app

RUN apk add --no-cache libc6-compat curl

# Copy package files and install all deps (including devDependencies)
COPY package*.json ./
RUN npm ci

# Copy source (overridden by volume in dev)
COPY . .

# Create non-root user
RUN addgroup -g 1001 -S nodejs && \
    adduser -S nextjs -u 1001 -G nodejs

USER nextjs

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
  CMD wget --quiet --tries=1 --spider http://127.0.0.1:3000 || exit 1

CMD ["npm", "run", "dev"]

# =============================================================================
# Stage 3: Builder
# =============================================================================
FROM node:24-alpine AS builder

WORKDIR /app

RUN apk add --no-cache libc6-compat

# Copy dependencies from deps stage
COPY --from=deps /app/node_modules ./node_modules

# Copy source code
COPY . .

# Build-time public env vars (baked into the JS bundle by Next.js)
ARG NEXT_PUBLIC_API_URL
ARG NEXT_PUBLIC_WS_URL
ARG NEXT_PUBLIC_SOCKET_URL
ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_APP_NAME=TicketPlatform
ARG NEXT_PUBLIC_TURNSTILE_SITE_KEY
# The buyers' app in the stores: « Billets uniquement dans l'app » offered, links of zaya.live/app
ARG NEXT_PUBLIC_ZAYA_APP_AVAILABLE
ARG NEXT_PUBLIC_ZAYA_APP_IOS_URL
ARG NEXT_PUBLIC_ZAYA_APP_ANDROID_URL
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_WS_URL=$NEXT_PUBLIC_WS_URL
ENV NEXT_PUBLIC_SOCKET_URL=$NEXT_PUBLIC_SOCKET_URL
ENV NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL
ENV NEXT_PUBLIC_APP_NAME=$NEXT_PUBLIC_APP_NAME
ENV NEXT_PUBLIC_TURNSTILE_SITE_KEY=$NEXT_PUBLIC_TURNSTILE_SITE_KEY
ENV NEXT_PUBLIC_ZAYA_APP_AVAILABLE=$NEXT_PUBLIC_ZAYA_APP_AVAILABLE
ENV NEXT_PUBLIC_ZAYA_APP_IOS_URL=$NEXT_PUBLIC_ZAYA_APP_IOS_URL
ENV NEXT_PUBLIC_ZAYA_APP_ANDROID_URL=$NEXT_PUBLIC_ZAYA_APP_ANDROID_URL
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production

# Build Next.js application with standalone output (type errors stop the deploy here)
RUN npm run build

# =============================================================================
# Stage 4: Runner (Production)
# =============================================================================
FROM node:24-alpine AS runner

WORKDIR /app

RUN apk add --no-cache curl dumb-init

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

# Create non-root user
RUN addgroup -g 1001 -S nodejs && \
    adduser -S nextjs -u 1001 -G nodejs

# Copy public assets
COPY --from=builder /app/public ./public

# Create .next directory and set ownership
RUN mkdir .next && chown nextjs:nodejs .next

# Copy standalone output (Next.js standalone mode)
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

USER nextjs

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
  CMD wget --quiet --tries=1 --spider http://127.0.0.1:3000 || exit 1

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "server.js"]
