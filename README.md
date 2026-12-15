# iuk-factory

Dark Factory für die iuk-suite: ein Next.js-Dienst, der Claude-Code-Agenten für Server-Alarme,
Feature-Wünsche und Updates startet. Weboberfläche (Admin, Warteschlange, Transkripte) und
Worker laufen aus demselben Image (`ghcr.io/rubenvitt/iuk-factory:main`).

## Entwicklung

```sh
pnpm install
pnpm dev          # http://localhost:3000, Health: /api/health
pnpm lint && pnpm typecheck && pnpm test
```

## Image

```sh
docker build --build-arg GIT_SHA=$(git rev-parse HEAD) -t iuk-factory .
```

Der Server lauscht auf Port 3000, Daten liegen unter `/data`.
