import { Result } from "antd";

export default function Forbidden() {
  return <Result status="403" title="Kein Zugriff" subTitle="Nur für Admins." />;
}
