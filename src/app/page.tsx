import { redirect } from "next/navigation";
import { requireUser } from "@/auth";

export default async function Home() {
  const { role } = await requireUser();
  redirect(role === "admin" ? "/admin" : "/wuensche");
}
