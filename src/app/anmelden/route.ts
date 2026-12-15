import { signIn } from "@/auth";

// Straight to Pocket ID instead of the Auth.js default sign-in page.
export async function GET() {
  return signIn("pocket-id", { redirectTo: "/" });
}
