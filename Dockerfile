# Stage 1: build the static site. `npm run build` first regenerates the seed
# (seed/ + public/data + public/media) via its pre-hook, so dist/ carries the
# demo gallery and the image also carries the private seed library.
FROM node:24-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

# Stage 2: serve it, as uid 101 on 8080, writing nothing outside /tmp (see
# nginx/nginx.conf) -- which is what lets the chart run this with a read-only root
# filesystem and every capability dropped.
# `stable`, not a number: it was pinned to 1.28, which stopped getting fixes when
# 1.30 came out, and nothing said so. And nginx's own image, because the
# unprivileged one built from it can be three security releases behind.
FROM nginx:stable-alpine
LABEL org.opencontainers.image.source="https://github.com/rounakdatta/itineris"
COPY nginx/nginx.conf /etc/nginx/nginx.conf
COPY nginx/default.conf /etc/nginx/conf.d/default.conf
COPY nginx/security-headers.conf /etc/nginx/security-headers.conf
COPY --from=builder /app/dist /usr/share/nginx/html
# The private half of the seed, OUTSIDE the served root: the chart's
# initContainer copies it onto a fresh volume so the admin finds a library.
COPY --from=builder /app/seed/library /seed/library
# What Alpine has fixed since the base image was made.
RUN apk upgrade --no-cache
USER 101
EXPOSE 8080
