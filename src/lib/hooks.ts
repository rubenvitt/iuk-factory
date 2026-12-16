import { onOpsFinished } from "./alerts";
import { enqueueFeatureReview, onFeatureReviewFinished } from "./github/feature-merge";
import { onDevJobFinished, onUpdateReviewFinished } from "./github/publish";
import { registerFinishHook } from "./jobs";
import { onFeatureFinished } from "./requests";

let registered = false;

/** Single place for finish hooks; order: GitHub -> requests -> alerts. */
export function ensureHooksRegistered(): void {
  if (registered) return;
  registered = true;
  registerFinishHook("feature", onDevJobFinished);
  registerFinishHook("update_sweep", onDevJobFinished);
  registerFinishHook("update_review", onUpdateReviewFinished);
  registerFinishHook("feature", onFeatureFinished);
  registerFinishHook("feature", enqueueFeatureReview);
  registerFinishHook("feature_review", onFeatureReviewFinished);
  registerFinishHook("ops", onOpsFinished);
}
