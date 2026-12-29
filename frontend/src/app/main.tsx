import { language, tr } from '../shared/i18n';
import { Component, lazy, Suspense, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useHealth } from './health';
import { Account } from '../shared/api/queries';
import { ConfirmDialog, focusDialogTrigger } from '../shared/ui/Dialog';
import { ToastRegion } from '../shared/ui/toast';
import { SessionBoundary } from '../shared/ui/SessionBoundary';
import { Waiting, Problem } from '../shared/ui';
import { Inbox } from '../features/notifications';
import { Access, Profile } from '../features/identity';
import { useRoute } from './route';
import { useSession } from './session';
import './theme.css';
import { Panda } from './shell/Panda';
import { Header } from './shell/Header';
import { PupilNavigation } from './shell/PupilNavigation';
import { Studio } from './shell/Studio';
import { Illustration } from './shell/Illustration';
import { AdminHeader, adminPage } from './admin/Header';

const Panel = lazy(() => import('./admin/Panel'));

const PreviousHomework = lazy(() => import('./PreviousHomework'));
const Quick = lazy(() => import('../features/vocabulary').then((m) => ({ default: m.QuickWords })));
const Study = lazy(() => import('./Study'));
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
        <h1>{tr('Не удалось открыть страницу')}</h1>
        <button onClick={() => location.reload()}>{tr('Обновить')}</button>
      </main>
    ) : (
      this.props.children
    );
  }
}
function App() {
  const { state, error, hidden, verify, changed, passwordChanged } = useSession();
  const route = useRoute();
  const { section, id, block, month, day, action, back, leave } = route;
  const user = state?.user;
  const support = user?.role === 'support';
  const teacher = user?.role === 'teacher';
  const preview = teacher && section === 'preview' && !!id;
  const health = useHealth();
  const [reviewPosition, setReviewPosition] = useState<{
    generation: number;
    student: number;
    filter: string;
    pages: string[];
  }>();
  function screen() {
    if (!state || !user) return null;
    if (section === 'settings' && !support)
      return <Profile changed={changed} passwordChanged={passwordChanged} refresh={verify} />;
    if (section === 'connections' && (teacher || support)) return <Connections />;
    if (support)
      return (
        <Panel
          draftId={section === 'drafts' ? id : 0}
          drafts={section === 'drafts'}
          session={state.session}
          health={health}
        />
      );
    if (section === 'homework') return <PreviousHomework revisionId={id} />;
    if (teacher && (section === 'drafts' || section === 'library'))
      return <Materials draftId={id} library={section === 'library'} />;
    if (teacher && section === 'bookmarks') return <Study section="bookmarks" id={id} month="" />;
    if (!teacher && section === 'bookmarks')
      return <StudentBookmarks studentId={id && id !== user.student_id ? 0 : (user.student_id ?? 0)} />;
    if (!teacher && section === 'practice')
      return <StudentWorks key={section} studentId={user.student_id ?? 0} practice />;
    if (section === 'quick' && user.role === 'student' && user.student_id)
      return (
        <Quick student_id={user.student_id} mascot={state.session.mascot && <Panda role="student" />} />
      );
    if (section === 'words' || section === 'progress' || (section === 'billing' && teacher))
      return (
        <Study
          section={section}
          id={id}
          month={month}
          wordId={section === 'words' && block ? block : undefined}
        />
      );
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
          <p role="alert">{tr('Карточка недоступна для вашей роли.')}</p>
        </main>
      );
    if (section === 'calendar')
      return (
        <Calendar studentId={teacher ? id : 0} day={day} month={month} action={teacher ? action : ''} />
      );
    if (section === 'works')
      return teacher ? (
        <TeacherWorks
          studentId={id}
          filter={action}
          initialPages={
            reviewPosition?.generation === state.generation &&
            reviewPosition.student === id &&
            reviewPosition.filter === action
              ? reviewPosition.pages
              : []
          }
          remember={(pages) =>
            setReviewPosition({ generation: state.generation, student: id, filter: action, pages })
          }
        />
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
              ? tr('Не удалось проверить состояние студии.')
              : health.data.status === 'degraded'
                ? tr('Обновления могут приходить с задержкой.')
                : tr('Студия временно недоступна.')}
          </div>
        )}
      {!state ? (
        <main>
          {error != null ? <Problem error={error} retry={() => void verify(true)} /> : <Waiting />}
        </main>
      ) : (
        <SessionBoundary
          key={state.generation}
          blocked={hidden || error != null}
          error={error}
          retry={() => void verify(true)}
        >
          <div
            className={user && !support ? 'studio-shell' : undefined}
            onClickCapture={focusDialogTrigger}
          >
            {user ? (
              <Account.Provider value={{ user, generation: state.generation }}>
                <Studio.Provider value={state.session}>
                  <ToastRegion />
                  {leave && (
                    <ConfirmDialog
                      message={tr(
                        'Покинуть урок? Активный звонок завершится. Несохранённые изменения будут потеряны.',
                      )}
                      {...leave}
                    />
                  )}
                  <PupilNavigation route={route}>
                    {support ? (
                      <AdminHeader
                        passwordChanged={passwordChanged}
                        section={section}
                        session={state.session}
                        changed={changed}
                      />
                    ) : (
                      !preview && <Header section={section} />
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
                  </PupilNavigation>
                </Studio.Provider>
              </Account.Provider>
            ) : (
              <Access
                session={state.session}
                changed={changed}
                illustration={<Illustration mascot={state.session.mascot} />}
              />
            )}
          </div>
        </SessionBoundary>
      )}
    </>
  );
}
document.documentElement.lang = language;
document.title = 'DiLMS · ' + tr('Студия');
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
