import { Button } from "antd";
import { EmptyState } from "./_ui/EmptyState";

export default function Forbidden() {
  return (
    <div className="center-page">
      <EmptyState
        illustration="lock"
        title="Kein Zugriff"
        text="Diese Seite ist nur für Admins."
        action={<Button href="/wuensche">Zu meinen Wünschen</Button>}
        boxed={false}
        size={88}
      />
    </div>
  );
}
