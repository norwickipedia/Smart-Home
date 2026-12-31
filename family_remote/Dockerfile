# Family Remote — Home Assistant add-on image (built on the Pi by the Supervisor).
FROM node:22-alpine AS build
WORKDIR /src

COPY web/package.json web/package-lock.json web/
RUN cd web && npm ci --no-audit --no-fund
COPY server/package.json server/package-lock.json server/
RUN cd server && npm ci --no-audit --no-fund

COPY web web
COPY server server
RUN cd web && npm run build && cd ../server && npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production \
    WEB_DIST=/app/web/dist \
    DATA_DIR=/data
COPY server/package.json server/package-lock.json server/
RUN cd server && npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /src/server/dist server/dist
COPY --from=build /src/web/dist web/dist

LABEL io.hass.type="addon" io.hass.version="0.2.9"
WORKDIR /app/server
CMD ["node", "dist/index.js"]
