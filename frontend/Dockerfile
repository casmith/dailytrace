# syntax=docker/dockerfile:1
# Next.js frontend: a static export served by nginx.
#
# The build stage runs once, natively, on the build machine ($BUILDPLATFORM).
# A static export is the same HTML and JS on every architecture, so there is
# nothing to build per platform. Only the nginx stage is per-platform, and it
# has no RUN steps, so the arm64 image needs no emulation. Building under QEMU
# used to crash intermittently ("qemu: uncaught target signal 4 (Illegal
# instruction)") and leave `npm ci` hanging.
#
# Keep RUN steps out of the runner stage: without QEMU on the build machine
# they fail for arm64 with "exec format error".
FROM --platform=$BUILDPLATFORM node:24-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:alpine AS runner
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/out /usr/share/nginx/html
EXPOSE 8080
