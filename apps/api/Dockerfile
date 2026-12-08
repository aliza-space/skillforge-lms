# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS base

RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install full dependencies (for build + Prisma migration stages)
FROM base AS deps

COPY package.json package-lock.json ./
RUN npm ci

# Generate Linux Prisma Client and compile NestJS production bundle
FROM deps AS build

COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY prisma ./prisma
COPY src ./src

RUN npx prisma generate && npm run build

# Dedicated one-shot migration stage (used by Compose migrate service)
FROM build AS migrator

USER node
CMD ["sh", "-c", "npx prisma migrate deploy && node prisma/apply-reco-grants.js"]

# Install production-only dependencies without devDependencies
FROM base AS prod-deps

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Copy Linux-generated Prisma Client artifacts from build stage
COPY --from=build /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=build /app/node_modules/@prisma/client ./node_modules/@prisma/client

# Production runtime image (non-root user, no build tools or devDependencies)
FROM base AS runtime

ENV NODE_ENV=production \
    API_PORT=3001

COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/prisma/schema.prisma ./prisma/schema.prisma

RUN chown -R node:node /app
USER node

EXPOSE 3001

HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=6 \
  CMD node -e "fetch('http://127.0.0.1:3001/api/v1/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/main.js"]
