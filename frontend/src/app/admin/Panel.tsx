import { Language } from '../../shared/ui/Language';
import { locale, tr } from '../../shared/i18n';
import {
  ArrowLeft,
  CalendarDays,
  Database,
  GraduationCap,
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
  const unknown = health.isPending ? tr('Проверка…') : tr('Нет данных');
  const unavailable = accounts.isPending ? '…' : '—';
  const events = totals?.events_backend;
  return (
    <>
      <dl className="admin-metrics" aria-label={tr('Состояние студии')}>
        <Metric
          Icon={Database}
          label={tr('База данных')}
          online={checks?.database}
          value={!checks ? unknown : checks.database ? tr('Подключена') : tr('Нет связи')}
        />
        <Metric
          Icon={Radio}
          label={events === 'redis' ? tr('Обновления · Redis') : tr('Обновления')}
          online={checks?.events}
          value={
            !checks
              ? unknown
              : !checks.events
                ? tr('Нет связи')
                : events === 'memory'
                  ? tr('Локально')
                  : tr('На связи')
          }
        />
        <Metric
          Icon={GraduationCap}
          label={tr('Ученики')}
          value={totals?.student_count ?? unavailable}
        />
        <Metric Icon={CalendarDays} label={tr('Занятия')} value={totals?.lesson_count ?? unavailable} />
      </dl>
      {(health.isError || (checks && checks.status !== 'ok')) && (
        <p className="problem" role="alert">
          {health.isError
            ? tr('Не удалось проверить состояние студии. Обновите сводку.')
            : checks?.status === 'unavailable'
              ? tr('Студия временно недоступна.')
              : tr('Обновления могут приходить с задержкой.')}
        </p>
      )}
    </>
  );
}

function Overview({ session, health }: { session: Session; health: Health }) {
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
            {tr('Администратор · ')}
            {user.name}
          </div>
          <h1>{tr('Техническая панель')}</h1>
        </div>
        <div className="inline admin-actions">
          <Language personal={user.language ?? null} />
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
            {tr('Обновить всё')}
          </button>
        </div>
      </div>
      <Summary health={health} accounts={accounts} />
      {health.dataUpdatedAt > 0 && (
        <small className="last-check">
          {health.isError ? tr('Последняя успешная проверка') : tr('Проверка служб')} ·{' '}
          <time dateTime={new Date(health.dataUpdatedAt).toISOString()}>
            {new Date(health.dataUpdatedAt).toLocaleTimeString(locale)}
          </time>
        </small>
      )}
      {session.setup_required && (
        <section className="paper stack">
          <h2>{tr('Приглашение преподавателю')}</h2>
          <p>
            {tr(
              'Передайте преподавателю адрес студии и отдельно одноразовый код. На одном устройстве откройте студию в другом профиле браузера и выберите «Создать студию».',
            )}
          </p>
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
  draftId = 0,
  ...props
}: {
  drafts: boolean;
  draftId?: number;
  session: Session;
  health: Health;
}) {
  if (!drafts) return <Overview {...props} />;
  return (
    <main className="stack">
      <a className="inline" href="#today">
        <ArrowLeft size={17} />
        {tr('К технической панели')}
      </a>
      <h1>{tr('Материалы из чата')}</h1>
      <Drafts draftId={draftId} />
    </main>
  );
}
