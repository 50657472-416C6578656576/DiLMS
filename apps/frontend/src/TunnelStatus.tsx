import "./tunnel-status.css";

const status = {
  pending: "Ожидает подключения",
  online: "На связи",
  offline: "Нет связи",
  disabled: "Выключен",
  error: "Ошибка подключения",
};

export type TunnelInfo = {
  name: string;
  tunnel_id: string;
  status: keyof typeof status;
};

export function TunnelStatus({ value }: { value: TunnelInfo["status"] }) {
  return (
    <span className="tunnel-status" data-status={value} role="status">
      {status[value]}
    </span>
  );
}
