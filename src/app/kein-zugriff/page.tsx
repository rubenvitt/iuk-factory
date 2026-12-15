import { Button } from "antd";
import { signOut } from "@/auth";
import { EmptyState } from "../_ui/EmptyState";

export default function NoAccess() {
  return (
    <div className="center-page">
      <EmptyState
        illustration="lock"
        title="Kein Zugriff"
        text="Dein Konto ist für die IUK Factory nicht freigeschaltet."
        boxed={false}
        size={88}
        action={
          <form
            action={async () => {
              "use server";
              await signOut({ redirectTo: "/" });
            }}
          >
            <Button htmlType="submit">Abmelden</Button>
          </form>
        }
      />
    </div>
  );
}
