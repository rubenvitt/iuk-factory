# iuk-factory – Projektregeln

- Code, Bezeichner, Dateinamen auf Englisch; Oberflächentexte, Doku, Kommentare, Commit-Botschaften auf Deutsch mit echten Umlauten.
- Nur pnpm (`pnpm add`, `pnpm dlx`), nie npm/yarn – außer `npm i -g pnpm@11.0.9` im Dockerfile (corepack fehlt seit Node 25). Version dort und `packageManager` zusammen anheben.
- Keine neue Abhängigkeit für etwas, das Node kann: GitHub-App-JWT per `node:crypto` (RS256), Globs per `path.matchesGlob`, HTTP per `fetch`, kein Octokit, keine Cron- oder Queue-Bibliothek.
- Die Factory merged nie und pusht nie auf `main`. Branches: `factory/<jobId>-<slug>`.
- Kein Agent-Prozess bekommt ein GitHub-Token mit Schreibrechten; nur read-only (`contents: read`, ein Repo) zum Klonen.
- `ANTHROPIC_API_KEY` darf in keiner Worker-Umgebung gesetzt sein (überschreibt das Abo); der Worker entfernt ihn vor dem Start von `claude`.
- PR-Titel, -Beschreibungen und Commits im öffentlichen iuk-suite-Repo enthalten weder den Wunschtext wörtlich noch Namen/E-Mail der Anfragenden.
- Transkripte sind append-only: `/data/factory/transcripts/<jobId>.jsonl`; nichts löscht sie.
- In der UI eingegebene Geheimnisse liegen AES-256-GCM-verschlüsselt (`FACTORY_SECRET_KEY`, 32 Byte base64) und gehen nie zurück an den Browser (Anzeige „gesetzt am …“).
- Ports: `web` lauscht im Container auf 3000; Host: `127.0.0.1:8102:3000` und `192.168.122.10:8103:3000`.
- Rollen aus dem OIDC-Claim `groups`: `server-admin` → Admin, `factory` → Nutzer, sonst 403.
- `worker/`: reines, löschbares TypeScript für `node` 26 (Type Stripping), `.ts`-Importendungen, keine Enums/Namespaces/Parameter-Properties, nie Importe aus `src/`. `bin/`: JavaScript-ESM mit `#!/usr/bin/env node`.
