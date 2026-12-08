# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS base

WORKDIR /app

# Install dependencies cleanly from lockfile
FROM base AS deps

COPY package.json package-lock.json ./
RUN npm ci

# Build Next.js standalone bundle (public build-time variables only; zero secrets)
FROM deps AS build

ARG NEXT_PUBLIC_APP_NAME="SkillForge LMS"
ENV NEXT_PUBLIC_APP_NAME=${NEXT_PUBLIC_APP_NAME} \
    NEXT_TELEMETRY_DISABLED=1

COPY next.config.ts tsconfig.json postcss.config.mjs ./
COPY src ./src
RUN mkdir -p public && npm run build

# Minimal non-root standalone runtime image
FROM base AS runtime

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0

RUN groupadd --system --gid 1001 nodejs \
    && useradd --system --uid 1001 --gid nodejs nextjs

COPY --from=build /app/public ./public
COPY --from=build --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=build --chown=nextjs:nodejs /app/.next/static ./.next/static

USER nextjs

EXPOSE 3000

HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=6 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
