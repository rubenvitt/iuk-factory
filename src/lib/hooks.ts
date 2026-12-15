import { onOpsFinished } from "./alerts";
import { registerFinishHook } from "./jobs";

let registered = false;

/** Single place for finish hooks; order: GitHub (Task 7) -> requests (Task 6) -> alerts (Task 5). */
export function ensureHooksRegistered(): void {
  if (registered) return;
  registered = true;
  registerFinishHook("ops", onOpsFinished);
}
