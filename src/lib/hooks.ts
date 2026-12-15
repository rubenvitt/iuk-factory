import { onOpsFinished } from "./alerts";
import { registerFinishHook } from "./jobs";
import { onFeatureFinished } from "./requests";

let registered = false;

/** Single place for finish hooks; order: GitHub (Task 7) -> requests (Task 6) -> alerts (Task 5). */
export function ensureHooksRegistered(): void {
  if (registered) return;
  registered = true;
  // Task 7: GitHub hook for "feature" goes here, before the requests hook.
  registerFinishHook("feature", onFeatureFinished);
  registerFinishHook("ops", onOpsFinished);
}
