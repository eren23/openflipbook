FROM node:22-alpine AS base
# node:22-alpine ships an old corepack whose registry fetch fails the pnpm
# signature/integrity check ("Internal Error ... fetchUrlStream"). Upgrade
# corepack first so `prepare` can download pnpm. Direct npm install of pnpm as a
# belt-and-suspenders fallback if corepack still can't activate.
RUN npm install -g corepack@latest \
 && (corepack enable && corepack prepare pnpm@9.15.9 --activate \
     || npm install -g pnpm@9.15.9)
ENV CI=1

FROM base AS deps
WORKDIR /repo
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY apps/web/package.json ./apps/web/
COPY packages/config/package.json ./packages/config/
RUN pnpm install --frozen-lockfile

FROM base AS builder
WORKDIR /repo
ENV NEXT_TELEMETRY_DISABLED=1
# Client flags are inlined at BUILD time (NEXT_PUBLIC_*): without these args
# the image silently ships the flag-off bundle — demo-stack sessions seeded
# world mode OFF while local dev (.env.local) had it on.
ARG NEXT_PUBLIC_WORLD_MODE
ARG NEXT_PUBLIC_WORLD_IDENTITY_STRICT=false
ARG NEXT_PUBLIC_DOM_LABELS
ARG NEXT_PUBLIC_ON_RAMP_COACH
ARG NEXT_PUBLIC_ENTER_COACH
ARG NEXT_PUBLIC_BENCH_UI
ARG NEXT_PUBLIC_DESCENT_AUTO
ARG NEXT_PUBLIC_SPATIAL_TRANSITIONS
ARG NEXT_PUBLIC_WORLD_LAYOUT_CONTROL
ARG NEXT_PUBLIC_WORLD_ROUTE_DRAW
ARG NEXT_PUBLIC_IMAGE_LED_COPY_FIRST
ARG NEXT_PUBLIC_WORLD_SCENES=0
ARG NEXT_PUBLIC_SKETCH_ENABLED=0
ARG NEXT_PUBLIC_CITY_EXPLORER
ARG NEXT_PUBLIC_CREATE_STUDIO
ENV NEXT_PUBLIC_WORLD_MODE=$NEXT_PUBLIC_WORLD_MODE \
    NEXT_PUBLIC_WORLD_IDENTITY_STRICT=$NEXT_PUBLIC_WORLD_IDENTITY_STRICT \
    NEXT_PUBLIC_DOM_LABELS=$NEXT_PUBLIC_DOM_LABELS \
    NEXT_PUBLIC_ON_RAMP_COACH=$NEXT_PUBLIC_ON_RAMP_COACH \
    NEXT_PUBLIC_ENTER_COACH=$NEXT_PUBLIC_ENTER_COACH \
    NEXT_PUBLIC_BENCH_UI=$NEXT_PUBLIC_BENCH_UI \
    NEXT_PUBLIC_DESCENT_AUTO=$NEXT_PUBLIC_DESCENT_AUTO \
    NEXT_PUBLIC_SPATIAL_TRANSITIONS=$NEXT_PUBLIC_SPATIAL_TRANSITIONS \
    NEXT_PUBLIC_WORLD_LAYOUT_CONTROL=$NEXT_PUBLIC_WORLD_LAYOUT_CONTROL \
    NEXT_PUBLIC_WORLD_ROUTE_DRAW=$NEXT_PUBLIC_WORLD_ROUTE_DRAW \
    NEXT_PUBLIC_IMAGE_LED_COPY_FIRST=$NEXT_PUBLIC_IMAGE_LED_COPY_FIRST \
    NEXT_PUBLIC_WORLD_SCENES=$NEXT_PUBLIC_WORLD_SCENES \
    NEXT_PUBLIC_SKETCH_ENABLED=$NEXT_PUBLIC_SKETCH_ENABLED \
    NEXT_PUBLIC_CITY_EXPLORER=$NEXT_PUBLIC_CITY_EXPLORER \
    NEXT_PUBLIC_CREATE_STUDIO=$NEXT_PUBLIC_CREATE_STUDIO
COPY --from=deps /repo/node_modules ./node_modules
COPY --from=deps /repo/apps/web/node_modules ./apps/web/node_modules
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json tsconfig.base.json ./
COPY packages/config ./packages/config
COPY apps/web ./apps/web
# Reuse the prepared package manager during compilation instead of downloading
# a separate Corepack version for the builder stage.
RUN COREPACK_ENABLE_PROJECT_SPEC=0 pnpm --filter @openflipbook/web build

# Independent queue execution uses the existing workspace tsx runtime. It does
# not need Next, a running web process, browser cookies or client build flags.
FROM base AS place-worker
RUN apk add --no-cache ffmpeg
WORKDIR /repo/apps/web
ENV NODE_ENV=production
COPY --from=deps /repo/node_modules /repo/node_modules
COPY --from=deps /repo/apps/web/node_modules ./node_modules
COPY package.json tsconfig.base.json /repo/
COPY packages/config /repo/packages/config
COPY apps/web/package.json apps/web/tsconfig.json ./
COPY apps/web/lib ./lib
COPY apps/web/scripts/place-build-worker.ts ./scripts/place-build-worker.ts
COPY apps/web/scripts/owner-recovery.ts ./scripts/owner-recovery.ts
COPY apps/web/scripts/operator-backup.ts ./scripts/operator-backup.ts
USER node
CMD ["node", "--import", "tsx", "scripts/place-build-worker.ts"]

FROM base AS runner
# Archive imports verify saved video streams locally without provider calls.
RUN apk add --no-cache ffmpeg
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
RUN addgroup --system --gid 1001 nodejs \
 && adduser --system --uid 1001 nextjs
COPY --from=builder --chown=nextjs:nodejs /repo/apps/web/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /repo/apps/web/.next/static ./apps/web/.next/static
# Next standalone does NOT bundle public/ — without this copy every static
# asset (theme-init.js, og.png, demo media) 404s on the docker stack.
COPY --from=builder --chown=nextjs:nodejs /repo/apps/web/public ./apps/web/public
USER nextjs
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
