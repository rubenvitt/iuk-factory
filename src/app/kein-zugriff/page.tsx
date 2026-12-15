import { Result } from "antd";
import { signOut } from "@/auth";

export default function NoAccess() {
  return (
    <Result
      status="403"
      title="Kein Zugriff"
      subTitle="Dein Konto ist für die IUK Factory nicht freigeschaltet."
      extra={
        <form
          action={async () => {
            "use server";
            await signOut({ redirectTo: "/" });
          }}
        >
          <button type="submit">Abmelden</button>
        </form>
      }
    />
  );
}
