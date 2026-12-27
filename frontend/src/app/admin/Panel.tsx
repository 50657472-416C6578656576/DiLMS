import {
  ArrowLeft,
  CalendarDays,
  Database,
  GraduationCap,
  KeyRound,
  Radio,
  RefreshCw,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react';
import { Accounts, Invite, useAccounts } from '../../features/identity';
import { Drafts, Tunnels } from '../../features/integrations';
import { useAccount, useRefresh, type Session } from '../../shared/api/queries';
import type { useHealth } from '../health';

type Health = ReturnType<typeof useHealth>;
type Counts = ReturnType<typeof useAccounts>;

function Metric({
  Icon,
  label,
  value,
  online,
}: {
  Icon: LucideIcon;
  label: string;
  value: string | number;
  online?: boolean | undefined;
}) {
  return (
    <div>
      <div className="admin-symbol" aria-hidden="true">
        <Icon size={22} />
      </div>
      <dt>{label}</dt>
      <dd
        className={online === undefined ? '' : 'admin-indicator'}
        data-state={online === undefined ? undefined : online ? 'ok' : 'error'}
      >
        {value}
      </dd>
    </div>
  );
}

function Summary({ health, accounts }: { health: Health; accounts: Counts }) {
  const checks = health.isError ? undefined : health.data;
  const totals = accounts.isError ? undefined : accounts.data;
  const unknown = health.isPending ? 'Проверка…' : 'Нет данных';
  const unavailable = accounts.isPending ? '…' : '—';
  const events = totals?.events_backend;
  return (
    <>
      <dl className="admin-metrics" aria-label="Состояние студии">
        <Metric
          Icon={Database}
          label="База данных"
          online={checks?.database}
          value={!checks ? unknown : checks.database ? 'Подключена' : 'Нет связи'}
        />
        <Metric
          Icon={Radio}
          label={events === 'redis' ? 'Обновления · Redis' : 'Обновления'}
          online={checks?.events}
          value={
            !checks
              ? unknown
              : !checks.events
                ? 'Нет связи'
                : events === 'memory'
                  ? 'Локально'
                  : 'На связи'
          }
        />
        <Metric Icon={GraduationCap} label="Ученики" value={totals?.student_count ?? unavailable} />
        <Metric Icon={CalendarDays} label="Занятия" value={totals?.lesson_count ?? unavailable} />
      </dl>
      {(health.isError || (checks && checks.status !== 'ok')) && (
        <p className="problem" role="alert">
          {health.isError
            ? 'Не удалось проверить состояние студии. Обновите сводку.'
            : checks?.status === 'unavailable'
              ? 'Студия временно недоступна.'
              : 'Обновления могут приходить с задержкой.'}
        </p>
      )}
    </>
  );
}

function Overview({
  session,
  health,
  passwordChanged,
}: {
  session: Session;
  health: Health;
  passwordChanged: boolean;
}) {
  const user = useAccount();
  const accounts = useAccounts();
  const refresh = useRefresh();
  const updating = health.isFetching || accounts.isFetching;
  return (
    <main className="stack admin-panel">
      <div className="inline between admin-heading">
        <div>
          <div className="inline admin-byline">
            <ShieldCheck size={16} />
            Администратор · {user.name}
          </div>
          <h1>Техническая панель</h1>
        </div>
        <div className="inline admin-actions">
          <a className="button quiet" href="#settings">
            <KeyRound size={17} />
            Сменить пароль
          </a>
          <button
            className="quiet"
            disabled={updating}
            onClick={() => {
              void health.refetch();
              void accounts.refetch();
              void refresh('tunnels');
            }}
          >
            <RefreshCw className={updating ? 'spinner' : ''} size={16} />
            Обновить всё
          </button>
        </div>
      </div>
      {passwordChanged && (
        <p className="admin-feedback" role="status">
          Пароль изменён. Остальные сеансы завершены.
        </p>
      )}
      <Summary health={health} accounts={accounts} />
      {health.dataUpdatedAt > 0 && (
        <small className="last-check">
          {health.isError ? 'Последняя успешная проверка' : 'Проверка служб'} ·{' '}
          <time dateTime={new Date(health.dataUpdatedAt).toISOString()}>
            {new Date(health.dataUpdatedAt).toLocaleTimeString('ru-RU')}
          </time>
        </small>
      )}
      {session.setup_required && (
        <section className="paper stack">
          <h2>Приглашение преподавателю</h2>
          <p>Передайте одноразовый код преподавателю для регистрации в этой студии.</p>
          <Invite />
        </section>
      )}
      <Tunnels />
      <Accounts query={accounts} />
    </main>
  );
}

export default function Panel({
  drafts,
  ...props
}: {
  drafts: boolean;
  session: Session;
  health: Health;
  passwordChanged: boolean;
}) {
  if (!drafts) return <Overview {...props} />;
  return (
    <main className="stack">
      <a className="inline" href="#today">
        <ArrowLeft size={17} />К технической панели
      </a>
      <h1>Материалы из чата</h1>
      <Drafts />
    </main>
  );
}
