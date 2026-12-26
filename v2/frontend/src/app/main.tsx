import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import {
  BookOpen,
  CalendarDays,
  ClipboardCheck,
  House,
  LogOut,
  MessageCircle,
  Settings,
  UsersRound,
} from 'lucide-react';
import { api, read } from '../shared/api/client';
import { Account, type Profile as User } from '../shared/api/queries';
import { safeUrl } from '../shared/lib/navigation';
import { Form, Waiting, Problem } from '../shared/ui';
import { Access, Admin, Profile, StudentPage, Students, logout } from '../features/identity';
import { useRoute } from './route';
import { useSession } from './session';
import './theme.css';

const Quick = lazy(() => import('../features/vocabulary').then((m) => ({ default: m.QuickWords })));
const Study = lazy(() => import('./Study'));
const Inbox = lazy(() => import('../features/notifications').then((m) => ({ default: m.Inbox })));
const Connections = lazy(() =>
  import('../features/integrations').then((m) => ({ default: m.Connections })),
);
const Calendar = lazy(() => import('./Calendar'));
const Today = lazy(() => import('./Today'));
const Program = lazy(() => import('../features/planning').then((m) => ({ default: m.Program })));
const Room = lazy(() => import('./Room'));
const Works = lazy(() => import('./Works'));

class Boundary extends Component<{ children: ReactNode }, { error: boolean }> {
  state = { error: false };
  static getDerivedStateFromError() {
    return { error: true };
  }
  render() {
    return this.state.error ? (
      <main>
        <h1>Не удалось открыть страницу</h1>
        <button onClick={() => location.reload()}>Обновить</button>
      </main>
    ) : (
      this.props.children
    );
  }
}
function Health() {
  const check = useQuery({
    queryKey: ['health'],
    queryFn: ({ signal }) => read(api.GET('/api/v2/health', { signal })),
    retry: false,
    refetchInterval: 60_000,
  });
  if (check.isPending || check.data?.status === 'ok') return null;
  return (
    <div role="status" className="notice">
      {check.data?.database ? 'Обновления могут приходить с задержкой.' : 'Студия временно недоступна.'}
    </div>
  );
}
function Panda({ role }: { role: User['role'] }) {
  const [happy, setHappy] = useState(false);
  useEffect(() => {
    const celebrate = () => setHappy(true);
    window.addEventListener('answer-correct', celebrate);
    const timer = happy ? window.setTimeout(() => setHappy(false), 1200) : undefined;
    return () => {
      clearTimeout(timer);
      window.removeEventListener('answer-correct', celebrate);
    };
  }, [happy]);
  return (
    <button
      aria-label="Помахать панде"
      className={'panda ' + (happy ? 'happy' : '')}
      onClick={() => setHappy(true)}
    >
      🐼<span>{happy ? '👋' : role === 'teacher' ? '📗' : role === 'support' ? '🎧' : '🎋'}</span>
    </button>
  );
}
function App() {
  const { state, error, hidden, verify, changed } = useSession();
  const { section, id, block, month } = useRoute();
  const user = state?.user;
  const support = user?.role === 'support';
  const teacher = user?.role === 'teacher';
  const preview = teacher && section === 'preview' && !!id;
  const messenger = user && 'messenger_url' in user ? safeUrl(user.messenger_url) : undefined;
  const nav = support
    ? [{ to: 'today', label: 'Аккаунты', Icon: UsersRound }]
    : [
        { to: 'today', label: 'Сегодня', Icon: House },
        ...(teacher ? [{ to: 'students', label: 'Ученики', Icon: UsersRound }] : []),
        { to: 'calendar', label: teacher ? 'Календарь' : 'Уроки', Icon: CalendarDays },
        { to: 'works', label: teacher ? 'Проверка' : 'Мои работы', Icon: ClipboardCheck },
      ];
  function screen() {
    if (!state || !user) return null;
    if (section === 'settings') return <Profile changed={changed} refresh={verify} />;
    if (section === 'connections' && (teacher || support)) return <Connections />;
    if (support) return <Admin session={state.session} />;
    if (section === 'quick' && user.role === 'student' && user.student_id)
      return <Quick student_id={user.student_id} />;
    if (section === 'words' || section === 'progress' || (section === 'billing' && teacher))
      return <Study section={section} id={id} />;
    if (section === 'inbox') return <Inbox />;
    if (section === 'students' && teacher) return <Students />;
    if (section === 'student' && teacher && id)
      return (
        <StudentPage id={id}>
          <Program studentId={id} initialMonth={month} key={id + '-' + month} />
        </StudentPage>
      );
    if (section === 'student' && !teacher)
      return (
        <main>
          <p role="alert">Карточка недоступна для вашей роли.</p>
        </main>
      );
    if (section === 'calendar') return <Calendar studentId={teacher ? id : 0} month={month} />;
    if (section === 'works') return <Works studentId={teacher ? id : (user.student_id ?? 0)} />;
    if ((section === 'lesson' || preview) && id)
      return <Room key={section + id} id={id} preview={!!preview} blockId={block} />;
    return <Today />;
  }
  return (
    <>
      <Health />
      {error != null ? (
        <main>
          <Problem error={error} retry={() => void verify(true)} />
        </main>
      ) : (
        (!state || hidden) && (
          <main>
            <Waiting />
          </main>
        )
      )}
      {state && (
        <div hidden={hidden || error != null} key={state.generation}>
          {!preview && (
            <header className="top">
              <div className="bar">
                <a className="brand" href="#today">
                  <BookOpen size={23} />
                  DiLMS
                </a>
                {user && (
                  <>
                    <nav aria-label="Разделы">
                      {nav.map(({ to, label, Icon }) => (
                        <a key={to} href={'#' + to} aria-current={section === to ? 'page' : undefined}>
                          <Icon size={18} />
                          {label}
                        </a>
                      ))}
                    </nav>
                    <div className="tools">
                      {messenger && (
                        <a
                          href={messenger}
                          target="_blank"
                          rel="noreferrer"
                          aria-label="Написать преподавателю"
                        >
                          <MessageCircle size={20} />
                        </a>
                      )}
                      <a href="#settings" aria-label="Настройки">
                        <Settings size={19} />
                        <span>{user.name}</span>
                      </a>
                      <Form
                        label={<LogOut aria-label="Выйти" size={19} />}
                        secondary
                        refresh={false}
                        run={async () => {
                          await logout();
                          changed();
                        }}
                      />
                    </div>
                  </>
                )}
              </div>
            </header>
          )}
          {user ? (
            <Account.Provider value={{ user, generation: state.generation }}>
              <Boundary key={section}>
                <Suspense
                  fallback={
                    <main>
                      <Waiting />
                    </main>
                  }
                >
                  {screen()}
                </Suspense>
              </Boundary>
              {state.session.mascot && !preview && <Panda role={user.role} />}
            </Account.Provider>
          ) : (
            <Access session={state.session} changed={changed} />
          )}
        </div>
      )}
    </>
  );
}
const root = document.getElementById('root');
const client = new QueryClient({
  defaultOptions: {
    queries: { retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false, gcTime: 0 },
    mutations: { retry: false },
  },
});
if (root)
  createRoot(root).render(
    <QueryClientProvider client={client}>
      <Boundary>
        <App />
      </Boundary>
    </QueryClientProvider>,
  );
