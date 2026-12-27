import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useHealth } from './health';
import { Account } from '../shared/api/queries';
import { Waiting, Problem } from '../shared/ui';
import { Access, Profile } from '../features/identity';
import { useRoute } from './route';
import { useSession } from './session';
import './theme.css';
import { Header } from './shell/Header';
import { Studio } from './shell/Studio';
import book from './shell/book.svg';
import { AdminHeader, adminPage } from './admin/Header';

const Panel = lazy(() => import('./admin/Panel'));

const Quick = lazy(() => import('../features/vocabulary').then((m) => ({ default: m.QuickWords })));
const Study = lazy(() => import('./Study'));
const Inbox = lazy(() => import('../features/notifications').then((m) => ({ default: m.Inbox })));
const Connections = lazy(() =>
  import('../features/integrations').then((m) => ({ default: m.Connections })),
);
const Calendar = lazy(() => import('./Calendar'));
const Students = lazy(() => import('./teacher/Students').then((m) => ({ default: m.Students })));
const StudentPage = lazy(() => import('./teacher/Students').then((m) => ({ default: m.StudentPage })));
const TeacherToday = lazy(() => import('./teacher/Today'));
const StudentToday = lazy(() => import('./student/Today'));
const StudentBookmarks = lazy(() => import('./student/Bookmarks'));
const Materials = lazy(() => import('./Materials'));
const Program = lazy(() => import('../features/planning').then((m) => ({ default: m.Program })));
const Room = lazy(() => import('./Room'));
const TeacherWorks = lazy(() => import('./teacher/Works'));
const StudentWorks = lazy(() => import('./student/Works'));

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
function App() {
  const { state, error, hidden, verify, changed } = useSession();
  const { section, id, block, month, action, back } = useRoute();
  const user = state?.user;
  const support = user?.role === 'support';
  const teacher = user?.role === 'teacher';
  const preview = teacher && section === 'preview' && !!id;
  const health = useHealth();
  const [passwordChanged, setPasswordChanged] = useState<number>();
  useEffect(() => {
    if (passwordChanged === undefined) return;
    const timeout = setTimeout(() => setPasswordChanged(undefined), 7000);
    return () => clearTimeout(timeout);
  }, [passwordChanged]);
  function screen() {
    if (!state || !user) return null;
    if (section === 'settings')
      return (
        <Profile
          changed={() => {
            if (support) setPasswordChanged(user.id);
            changed();
          }}
          refresh={verify}
        />
      );
    if (section === 'connections' && (teacher || support)) return <Connections />;
    if (support)
      return (
        <Panel
          drafts={section === 'drafts'}
          session={state.session}
          health={health}
          passwordChanged={passwordChanged === user.id}
        />
      );
    if (teacher && section === 'drafts') return <Materials />;
    if (!teacher && section === 'bookmarks')
      return <StudentBookmarks studentId={user.student_id ?? 0} />;
    if (!teacher && section === 'practice')
      return <StudentWorks key={section} studentId={user.student_id ?? 0} practice />;
    if (section === 'quick' && user.role === 'student' && user.student_id)
      return <Quick student_id={user.student_id} />;
    if (section === 'words' || section === 'progress' || (section === 'billing' && teacher))
      return <Study section={section} id={id} month={month} />;
    if (section === 'inbox') return <Inbox />;
    if (section === 'students' && teacher) return <Students />;
    if (section === 'student' && teacher && id)
      return (
        <StudentPage id={id} month={month}>
          <Program studentId={id} initialMonth={month} key={id + '-' + month} />
        </StudentPage>
      );
    if (section === 'student' && !teacher)
      return (
        <main>
          <p role="alert">Карточка недоступна для вашей роли.</p>
        </main>
      );
    if (section === 'calendar')
      return <Calendar studentId={teacher ? id : 0} month={month} action={teacher ? action : ''} />;
    if (section === 'works')
      return teacher ? (
        <TeacherWorks studentId={id} filter={action} />
      ) : (
        <StudentWorks key={section} initial={action} studentId={user.student_id ?? 0} />
      );
    if ((section === 'lesson' || section === 'work' || preview) && id)
      return (
        <Room
          key={section + id}
          id={id}
          preview={!!preview}
          blockId={block}
          focused={section === 'work'}
          back={back}
        />
      );
    return teacher ? <TeacherToday /> : <StudentToday />;
  }
  return (
    <>
      {(!support || adminPage(section) !== 'today' || error != null) &&
        !health.isPending &&
        (health.isError || health.data.status !== 'ok') && (
          <div role="status" className="notice">
            {health.isError
              ? 'Не удалось проверить состояние студии.'
              : health.data.status === 'degraded'
                ? 'Обновления могут приходить с задержкой.'
                : 'Студия временно недоступна.'}
          </div>
        )}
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
        <div
          hidden={hidden || error != null}
          key={state.generation}
          className={user && !support ? 'studio-shell' : undefined}
        >
          {user ? (
            <Account.Provider value={{ user, generation: state.generation }}>
              <Studio.Provider value={state.session}>
                {support ? (
                  <AdminHeader section={section} session={state.session} changed={changed} />
                ) : (
                  !preview && <Header section={section} changed={changed} />
                )}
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
              </Studio.Provider>
            </Account.Provider>
          ) : (
            <>
              <header className="top">
                <div className="bar">
                  <a className="brand" href="#today">
                    <img src={book} alt="" width="34" height="34" />
                    {state.session.name || 'DiLMS'}
                  </a>
                </div>
              </header>
              <Access session={state.session} changed={changed} />
            </>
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
