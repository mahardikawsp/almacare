# ==============================================================================
# Stage 1: Install dependencies
# ==============================================================================
FROM node:22-alpine AS deps
RUN apk add --no-cache libc6-compat openssl python3 make g++
WORKDIR /app

RUN corepack enable && corepack prepare pnpm@10 --activate

COPY package.json pnpm-lock.yaml* ./
RUN pnpm install --frozen-lockfile || pnpm install

# ==============================================================================
# Stage 2: Build NestJS & generate Prisma Client
# ==============================================================================
FROM node:22-alpine AS builder
RUN apk add --no-cache libc6-compat openssl
WORKDIR /app

RUN corepack enable && corepack prepare pnpm@10 --activate

COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Dummy DATABASE_URL so prisma generate never fails checking env presence
ENV DATABASE_URL="postgresql://build:build@localhost:5432/build"

RUN pnpm exec prisma generate
# Build uses higher memory only at build-time; runtime is capped strictly in runner stage
RUN NODE_OPTIONS="--max-old-space-size=1536" pnpm run build

# ==============================================================================
# Stage 3: Minimal production runner (low memory footprint, zero disk uploads)
# ==============================================================================
FROM node:22-alpine AS runner
RUN apk add --no-cache libc6-compat openssl
WORKDIR /app

ENV NODE_ENV=production
ENV HOST="0.0.0.0"
ENV PORT=3000
# Heap cap well below the 340m container limit to leave headroom for GC/buffers
ENV NODE_OPTIONS="--max-old-space-size=220"

RUN addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 nestjs

# Copy production runtime artifacts (photos are streamed directly to Google Drive)
COPY --from=builder --chown=nestjs:nodejs /app/package.json ./
COPY --from=builder --chown=nestjs:nodejs /app/node_modules ./node_modules
COPY --from=builder --chown=nestjs:nodejs /app/prisma ./prisma
COPY --from=builder --chown=nestjs:nodejs /app/dist ./dist

USER nestjs

EXPOSE 3000

CMD ["node", "dist/main.js"]
