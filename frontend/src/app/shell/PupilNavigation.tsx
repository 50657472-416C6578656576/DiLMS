import { tr } from '../../shared/i18n';
import {
  createContext,
  useContext,
  useId,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { BookMarked, ChartNoAxesCombined, ChevronDown, UsersRound, Wallet } from 'lucide-react';
import { listStudents } from '../../features/identity';
import type { Read } from '../../shared/api/client';
import { availableData, useAccount, useRead, useScope } from '../../shared/api/queries';
import { canLeave, go } from '../../shared/lib/navigation';
import { Problem } from '../../shared/ui';
import type { parseRoute } from '../route';
import { nextStudent, useLessonClock, type Meeting } from './lessonClock';

const links = [
  { to: 'words', label: tr('Словарь'), Icon: BookMarked },
  { to: 'progress', label: tr('Прогресс'), Icon: ChartNoAxesCombined },
  { to: 'billing', label: tr('Оплата'), Icon: Wallet },
];
type Route = ReturnType<typeof parseRoute>;
type Props = { route: Route; children: ReactNode };
type Pupil = { id: number; name: string };
const Panel = createContext<{
  section: string;
  studentId: number;
  choice: 'auto' | 'context' | number;
  people: Pupil[];
  select: (id: number) => void;
  loading: boolean;
  error: ReactNode;
} | null>(null);

export function usePanelStudent() {
  return useContext(Panel)?.studentId;
}

export function PupilNavigation({ route, children }: Props) {
  return useAccount().role === 'teacher' ? <Selection route={route}>{children}</Selection> : children;
}

function targetFor(route: Route, student: number) {
  const { section, month, action } = route;
  if (!student) return section === 'student' ? 'students' : section;
  const target = section + '/' + student;
  if (section === 'calendar' && month) return target + '/0/' + month;
  if (section === 'works' && action) return target + '/' + action;
  if ((section === 'student' || section === 'progress') && month) return target + '/' + month;
  return target;
}

// Subscribe without starting a second fetch, retaining an unused schedule or replacing
// the query function that the bell and calendar use when a mutation invalidates their data.
function useSchedule(section: string, visible: boolean) {
  const client = useQueryClient();
  const scope = useScope();
  const zone = useAccount().timezone;
  return useSyncExternalStore(client.getQueryCache().subscribe, () => {
    if (!visible) return undefined;
    if (section === 'today' || section === 'students') {
      const calendar = client.getQueryState<Meeting[]>([...scope, 'lessons', 0, zone, '']);
      if (calendar && availableData(calendar)) return calendar.data;
    }
    const home = client.getQueryState<Read<'/api/v2/home'>>([...scope, 'home']);
    return home && availableData(home)?.lessons;
  });
}

// The session boundary owns this choice, including while the panel is hidden.
function Selection({ route, children }: Props) {
  const [manual, setManual] = useState(0);
  const { section, block } = route;
  const id = section === 'drafts' ? 0 : route.id;
  const visible = ![
    'lesson',
    'work',
    'homework',
    'preview',
    'connections',
    'inbox',
    'settings',
  ].includes(section);
  const lessons = useSchedule(section, visible);
  const now = useLessonClock(lessons);
  const loadRoster = section === 'library' || section === 'drafts' || section === 'student';
  const roster = useRead(
    visible ? ['students', false] : ['hidden-panel'],
    (signal) => listStudents(signal),
    undefined,
    loadRoster,
  );
  const people = (availableData(roster) ?? []).filter((person) => !person.archived);
  const active = new Set(people.map((person) => person.id));
  const auto = people.length === 1 ? people[0]!.id : nextStudent(lessons ?? [], active, now);
  const expired = !!manual && roster.isSuccess && !active.has(manual);
  useLayoutEffect(() => {
    if (expired) setManual(0);
  }, [expired]);

  const study = section === 'bookmarks' || links.some(({ to }) => section === to);
  const unscopedWord = section === 'words' && !id && !!block;
  // An old link like #billing without an ID still needs a stable editor once it opens.
  const implicit = study && !id && !unscopedWord ? section : '';
  const [opened, setOpened] = useState<{ section: string; id: number }>();
  const pinned = implicit && opened?.section === implicit ? opened.id : 0;
  const studentId = unscopedWord ? 0 : id || pinned || (!expired && manual) || auto;
  useLayoutEffect(() => {
    if (!implicit) setOpened(undefined);
    else if (!pinned && studentId && roster.isSuccess) setOpened({ section: implicit, id: studentId });
  }, [implicit, pinned, studentId, roster.isSuccess]);

  function select(choice: number) {
    const next = choice || auto;
    if ((!study && !id) || (next === studentId && !unscopedWord)) {
      setManual(choice);
      return;
    }
    const target = targetFor(route, next);
    if (target === section && implicit) {
      if (canLeave()) {
        setManual(choice);
        setOpened(undefined);
      }
      return;
    }
    // A rejected history change can take another tick to rewind.
    window.addEventListener(
      'studio-route-decision',
      (event) => {
        if (event instanceof CustomEvent && event.detail === '#' + target) setManual(choice);
      },
      { once: true },
    );
    go(target);
  }

  return (
    <Panel.Provider
      value={
        !visible
          ? null
          : {
              section,
              people,
              studentId,
              select,
              choice:
                !manual && studentId === auto && !unscopedWord
                  ? 'auto'
                  : studentId === manual
                    ? manual
                    : 'context',
              loading: roster.isPending,
              error: loadRoster && roster.isError && !availableData(roster) && (
                <Problem error={roster.error} retry={() => void roster.refetch()} />
              ),
            }
      }
    >
      {children}
    </Panel.Provider>
  );
}

export function QuestionCount({ studentId }: { studentId: number }) {
  const client = useQueryClient();
  const scope = useScope();
  const count = useSyncExternalStore(client.getQueryCache().subscribe, () => {
    const home = client.getQueryState<Read<'/api/v2/home'>>([...scope, 'home']);
    return home && availableData(home)?.word_questions?.[studentId];
  });
  return count ? (
    <strong aria-label={tr('Вопросы без ответа · ') + count} title={tr('Вопросы без ответа')}>
      {count}
    </strong>
  ) : null;
}

export function PupilPanel() {
  const state = useContext(Panel);
  const description = useId();
  if (!state) return null;
  const { section, people, studentId, choice, select, loading, error } = state;
  const pupil = people.find((person) => person.id === studentId);
  const initials = pupil?.name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase();
  const placeholder = loading
    ? tr('Загружаем…')
    : studentId
      ? tr('Ученик недоступен')
      : people.length
        ? tr('Выберите ученика')
        : tr('Нет активных учеников');
  return (
    <div className="pupil-panel">
      <nav aria-label={tr('Панель ученика')}>
        {error || (
          <label className="pupil-switch">
            <span className="pupil-initials" aria-hidden="true">
              {initials || <UsersRound size={16} />}
            </span>
            <span id={description}>{pupil?.name || placeholder}</span>
            <ChevronDown size={16} aria-hidden />
            {pupil && choice === 'auto' && <small aria-hidden="true">{tr('Автоматически')}</small>}
            <select
              aria-label={tr('Выбор ученика')}
              aria-describedby={description}
              disabled={!people.length}
              value={pupil ? choice : ''}
              onChange={(event) =>
                select(event.target.value === 'auto' ? 0 : Number(event.target.value))
              }
            >
              {!pupil && (
                <option value="" disabled>
                  {placeholder}
                </option>
              )}
              {pupil && choice === 'context' && (
                <option value="context" disabled>
                  {tr('Открыт раздел · ')}
                  {pupil.name}
                </option>
              )}
              <option value="auto">{tr('Автоматически')}</option>
              {people.map((person) => (
                <option value={person.id} key={person.id}>
                  {person.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="pupil-sections">
          {links.map(({ to, label, Icon }) => (
            <a
              key={to}
              href={pupil ? '#' + to + '/' + pupil.id : undefined}
              aria-disabled={!pupil || undefined}
              aria-current={section === to ? 'page' : undefined}
            >
              <Icon size={17} /> {label}
              {pupil && to === 'words' && <QuestionCount studentId={pupil.id} />}
            </a>
          ))}
        </div>
      </nav>
    </div>
  );
}
