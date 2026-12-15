# Stage 1: Abhängigkeiten
FROM node:26-alpine AS deps
# Bau-Werkzeuge sind seit better-sqlite3 13 Pflicht (node-gyp baut das Binding aus den
# Quellen); sie bleiben in dieser Stage, das Binding wandert mit node_modules weiter.
RUN apk add --no-cache python3 make g++
# pnpm über npm, nicht über corepack: die Node-Images bündeln corepack seit Node 25 nicht mehr.
# Version hier und `packageManager` in package.json müssen zusammen angehoben werden.
RUN npm i -g pnpm@11.0.9
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

# Stage 2: Build
FROM node:26-alpine AS builder
RUN npm i -g pnpm@11.0.9
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm build

# Stage 3: Laufzeit. Der Agent baut in iuk-suite selbst (better-sqlite3), daher
# Werkzeuge, git und Claude Code im Laufzeit-Image.
FROM node:26-alpine AS runner
LABEL org.opencontainers.image.source=https://github.com/rubenvitt/iuk-factory
RUN apk add --no-cache git git-lfs bash python3 make g++ openssh-client \
    && npm i -g pnpm@11.0.9 @anthropic-ai/claude-code@2.1.347
# Das Node-Image bringt `node` mit uid 1000 mit; der Dienst läuft als `factory`.
RUN deluser --remove-home node \
    && adduser -D -u 1000 -h /home/factory factory
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"
ENV HOME=/home/factory

COPY --from=builder --chown=factory:factory /app/.next/standalone ./
COPY --from=builder --chown=factory:factory /app/.next/static ./.next/static
COPY --from=builder --chown=factory:factory /app/public ./public
COPY --from=builder --chown=factory:factory /app/drizzle ./drizzle
COPY --from=builder --chown=factory:factory /app/worker ./worker
# Worker und Agent-Werkzeuge: factory-worker (beide Rollen), iuk-act (Broker, nur ops), factory-report.
COPY --from=builder /app/bin /app/bin
RUN chmod 755 /app/bin/factory-worker /app/bin/iuk-act /app/bin/factory-report \
    && ln -s /app/bin/factory-worker /app/bin/iuk-act /app/bin/factory-report /usr/local/bin/

# /work: Arbeitsbereich des Dev-Workers (Volume übernimmt den Besitzer aus dem Image).
# Kein VOLUME /data: web bindet /data/factory per compose ein, worker-ops darf kein anonymes Volume bekommen.
RUN mkdir -p /data/factory/transcripts /work && chown -R factory:factory /data /work

# Nach den COPY-Zeilen, damit ein neuer Commit nur diese Metadaten-Schicht ändert.
ARG GIT_SHA=dev
ENV GIT_SHA=${GIT_SHA}

USER factory
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "server.js"]
