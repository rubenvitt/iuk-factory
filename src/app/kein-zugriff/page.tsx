import { Result } from "antd";

export default function NoAccess() {
  return <Result status="403" title="Kein Zugriff" subTitle="Dein Konto ist für die IUK Factory nicht freigeschaltet." />;
}
