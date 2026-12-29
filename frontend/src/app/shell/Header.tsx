import { tr } from '../../shared/i18n';
import { useEffect } from 'react';
import {
  BookMarked,
  CalendarDays,
  ChartNoAxesCombined,
  Files,
  House,
  MessageCircleMore,
  NotebookPen,
  Plug,
  Settings,
  UsersRound,
} from 'lucide-react';
import { useWork } from '../../features/practice';
import { NoticeBell } from '../../features/notifications';
import { useAccount } from '../../shared/api/queries';
import { safeUrl } from '../../shared/lib/navigation';
import { isActiveWork } from '../student/work';
import { useReviewQueue } from '../teacher/queue';
import { Panda } from './Panda';
import { PupilPanel } from './PupilNavigation';
import { useStudio } from './Studio';
import book from './book.svg';
import './studio.css';

function TeacherCount() {
  const queue = useReviewQueue();
  return queue.isSuccess && queue.data.total > 0 ? <b id="nav-count">{queue.data.total}</b> : null;
}
function StudentCount({ id }: { id: number }) {
  const work = useWork(id);
  const count = work.isSuccess ? work.data.filter(isActiveWork).length : 0;
  return count > 0 ? <b id="nav-count">{count}</b> : null;
}
function activeSection(section: string) {
  if (section === 'lesson') return 'calendar';
  if (section === 'student') return 'students';
  if (['work', 'practice', 'bookmarks'].includes(section)) return 'works';
  if (section === 'quick') return 'words';
  return section;
}
export function Header({ section }: { section: string }) {
  const user = useAccount();
  const teacher = user.role === 'teacher';
  const { name, mascot } = useStudio();
  const messenger = 'messenger_url' in user ? safeUrl(user.messenger_url) : undefined;
  const room = section === 'lesson' || section === 'work';
  const current =
    section === 'library'
      ? 'drafts'
      : teacher && section === 'bookmarks'
        ? 'students'
        : activeSection(section);
  const entries = [
    { to: 'today', label: tr('Сегодня'), Icon: House },
    ...(teacher ? [{ to: 'students', label: tr('Ученики'), Icon: UsersRound }] : []),
    { to: 'calendar', label: teacher ? tr('Календарь') : tr('Уроки'), Icon: CalendarDays },
    { to: 'works', label: teacher ? tr('Проверка') : tr('Мои работы'), Icon: NotebookPen },
    teacher
      ? { to: 'drafts', label: tr('Материалы'), Icon: Files }
      : { to: 'words', label: tr('Словарь'), Icon: BookMarked },
    ...(!teacher ? [{ to: 'progress', label: tr('Прогресс'), Icon: ChartNoAxesCombined }] : []),
  ];
  const title =
    entries.find((x) => x.to === current)?.label ??
    (
      {
        settings: tr('Настройки'),
        inbox: tr('Уведомления'),
        billing: tr('Оплата'),
        words: tr('Словарь'),
        progress: tr('Прогресс'),
        connections: tr('ChatGPT и MCP'),
      } as Record<string, string>
    )[section] ??
    tr('Студия');
  useEffect(() => {
    const original = document.title;
    document.title = title + ' · ' + name;
    return () => {
      document.title = original;
    };
  }, [name, title]);
  return (
    <header className="studio-header">
      <div className="studio-bar">
        {mascot && <Panda role={teacher ? 'teacher' : 'student'} />}
        <a className="studio-brand" href="#today">
          <img src={book} alt="" width="36" height="36" />
          <span>{name || 'DiLMS'}</span>
        </a>
        <nav
          className="studio-nav"
          aria-label={tr('Основное меню')}
          data-today={current === 'today' || undefined}
        >
          {entries.map(({ to, label, Icon }) => (
            <a
              key={to}
              href={'#' + to}
              aria-current={current === to ? 'page' : undefined}
              aria-label={label}
              aria-describedby={to === 'works' && !room ? 'nav-count' : undefined}
            >
              <Icon size={18} />
              <span>{label}</span>
              {to === 'works' &&
                !room &&
                (teacher ? (
                  <TeacherCount />
                ) : user.student_id ? (
                  <StudentCount id={user.student_id} />
                ) : null)}
            </a>
          ))}
        </nav>
        <div className="studio-actions">
          {teacher && !room && (
            <a
              className="studio-chatgpt"
              href="#connections"
              aria-label={tr('ChatGPT и MCP')}
              aria-current={section === 'connections' ? 'page' : undefined}
            >
              <Plug size={18} />
              <b>
                ChatGPT<span>{tr(' и MCP')}</span>
              </b>
            </a>
          )}
          <NoticeBell inRoom={room} />
          {messenger && (
            <a
              className="studio-contact"
              href={messenger}
              target="_blank"
              rel="noopener noreferrer"
              title={tr('Написать преподавателю')}
              aria-label={tr('Написать преподавателю')}
            >
              <MessageCircleMore size={19} />
            </a>
          )}
          <a
            href="#settings"
            title={tr('Настройки')}
            aria-label={tr('Настройки')}
            aria-current={section === 'settings' ? 'page' : undefined}
          >
            <span>{user.name}</span>
            <Settings size={19} />
          </a>
        </div>
      </div>
      {teacher && !room && <PupilPanel />}
    </header>
  );
}
