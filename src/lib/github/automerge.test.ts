import { describe, expect, it } from "vitest";
import { bumpLevel } from "./automerge";

describe("bumpLevel", () => {
  it.each([
    ["Bump next from 16.4.6 to 16.4.7", "patch"],
    ["Bump next from 16.4.6 to 16.5.0", "minor"],
    ["Bump next from 16.4.6 to 17.0.0", "major"],
    ["build(deps): Bump next from 16.4.6 to 16.5.1", "minor"],
    ["build(deps): bump next from 16.4.6 to 16.4.9", "patch"],
    ["build(deps-dev): bump @types/node from 26.6.11 to 26.6.12", "patch"],
    ["Bump vitest from 5.1.2 to 5.1.3 in /worker", "patch"],
    ["Bump actions/checkout from v4 to v5", "major"],
    ["Bump actions/setup-node from 4.1 to 4.2", "minor"],
    // 0.x: a minor jump breaks, in 0.0.x every jump does
    ["Bump drizzle-orm from 0.45.4 to 0.46.0", "major"],
    ["Bump drizzle-orm from 0.45.4 to 0.45.5", "patch"],
    ["Bump tiny from 0.0.3 to 0.0.4", "major"],
    // prereleases
    ["Bump next-auth from 5.0.0-beta.32 to 5.0.0-beta.33", "major"],
    ["Bump next from 16.4.6 to 16.5.0-canary.1", "major"],
    ["Bump python from 3.15.1 to 3.16.0a2", "major"],
    // nothing to auto-merge
    ["Bump the npm_and_yarn group across 1 directory with 2 updates", null],
    ["Bump next and react", null],
    ["Bump next from 16.4.7 to 16.4.6", null],
    ["Bump next from 16.4.6 to 16.4.6", null],
    ["Neue Funktion", null],
    // real titles from iuk-suite and iuk-server
    ["chore(deps): Bump jose from 6.2.17 to 6.2.18", "patch"],
    ["chore(deps-dev): Bump eslint from 10.15.0 to 10.16.0", "minor"],
    ["chore(deps): Bump binwiederhier/ntfy from v2.38.3 to v2.38.4", "patch"],
    ["chore(deps-dev): Bump @eslint/js from 9.39.5 to 10.0.1", "major"],
    ["Bump python from 3.15.2-slim to 3.16.0a2-slim in /stacks/beszel", "major"],
    ["Bump webfactory/ssh-agent from 0.9.0 to 0.10.0", "major"],
    ["chore(deps): Bump cookie from 0.18.2 to 0.18.3 in /apps/einsatzbuch/src-tauri in the cargo group across 1 directory", null],
  ])("%s → %s", (title, level) => {
    expect(bumpLevel(title)).toBe(level);
  });
});
