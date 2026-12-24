FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
COPY packages/agent/package.json ./packages/agent/
COPY packages/web/package.json ./packages/web/
COPY packages/server/package.json ./packages/server/
COPY packages/contracts/package.json ./packages/contracts/
COPY packages/evals/package.json ./packages/evals/
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY . .
RUN npm run dataset:download && npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0 DB_PATH=/var/lib/twiggy/twiggy.db
COPY --from=build /app/package*.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages ./packages
COPY --from=build /app/data ./data
RUN mkdir -p /var/lib/twiggy && chown node:node /var/lib/twiggy
USER node
EXPOSE 3000
HEALTHCHECK --interval=20s --timeout=5s --start-period=15s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1))"
CMD ["node","--import","tsx","packages/server/src/main.ts"]
