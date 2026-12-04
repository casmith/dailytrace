# syntax=docker/dockerfile:1
# NestJS API.
#
# The build stage runs once, natively, on the build machine ($BUILDPLATFORM),
# never under QEMU. Emulated `npm` runs crashed intermittently ("qemu: uncaught
# target signal 4 (Illegal instruction)") and hung. The production
# dependencies are pure JavaScript (no native addons, no per-platform
# binaries), so the same node_modules work on amd64 and arm64. Re-check that if
# you add a dependency with native code.
#
# Keep RUN steps out of the runner stage: without QEMU on the build machine
# they fail for arm64 with "exec format error".
FROM --platform=$BUILDPLATFORM node:24-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:24-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8081
COPY --from=builder /app/package*.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
USER node
EXPOSE 8081
CMD ["node", "dist/main"]
