# CAPlayground server image. Build from the repository root: docker compose -f compose.yaml -f compose.build.yaml build
# Debian rather than Alpine: the prebuilt native modules (sharp, Next's compiler) are the usual glibc ones.
# Node 22.13 is the oldest that has node:sqlite, where accounts are stored, without a flag.
ARG NODE_IMAGE=node:22-bookworm-slim

FROM ${NODE_IMAGE} AS build
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app/apps/web
COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY apps/web ./
# After the build: drop development packages, what only a build needs, and googleapis, which nothing imports.
RUN npm run build \
 && npm prune --omit=dev --no-audit --no-fund \
 && rm -rf .next/cache node_modules/@next/swc-* node_modules/lightningcss* node_modules/@tailwindcss \
      node_modules/tailwindcss node_modules/typescript node_modules/googleapis node_modules/@img/*linuxmusl*

FROM ${NODE_IMAGE}
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 CAPLAYGROUND_DIR=/data CAP_CERT_DIR=/data/certs
WORKDIR /app/apps/web
COPY LICENSE caplayground.env /app/
COPY scripts/load-config.cjs scripts/reset-admin.mjs /app/scripts/
COPY --from=build /app/apps/web/package.json /app/apps/web/next.config.mjs /app/apps/web/server.mjs /app/apps/web/server-tls.mjs ./
COPY --from=build /app/apps/web/public ./public
COPY --from=build /app/apps/web/node_modules ./node_modules
COPY --from=build /app/apps/web/.next ./.next
RUN mkdir -p /data .next/cache && chown node:node /data .next/cache
# "reset-admin" in the container's terminal: prints a new password for the admin account.
RUN printf '#!/bin/sh\nexec node /app/scripts/reset-admin.mjs "$@"\n' >/usr/local/bin/reset-admin && chmod 755 /usr/local/bin/reset-admin
USER node
EXPOSE 3000 3443
# Healthy means the account database answers, not only that the port does.
HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 CMD node -e 'require("https").get({host:"127.0.0.1",port:3443,path:"/api/auth/status",rejectUnauthorized:false},(r)=>{let b="";r.on("data",(c)=>(b+=c));r.on("end",()=>process.exit(r.statusCode===200&&JSON.parse(b).storageConfigured?0:1))}).on("error",()=>process.exit(1))'
CMD ["node", "server.mjs"]
