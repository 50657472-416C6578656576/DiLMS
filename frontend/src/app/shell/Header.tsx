import { useEffect } from 'react';
import {
  Bell,
  BookMarked,
  CalendarDays,
  Files,
  House,
  LogOut,
  MessageCircleMore,
  NotebookPen,
  Settings,
  UsersRound,
} from 'lucide-react';
import { logout } from '../../features/identity';
import { useWork } from '../../features/practice';
import { useHome } from '../../features/notifications';
import { useAccount } from '../../shared/api/queries';
import { canLeave, safeUrl } from '../../shared/lib/navigation';
import { Form } from '../../shared/ui';
import { isActiveWork } from '../student/work';
import { useReviewQueue } from '../teacher/queue';
import { Panda } from './Panda';
import { useStudio } from './Studio';
import book from './book.svg';
import './studio.css';

function TeacherCount() {
  const queue = useReviewQueue();
  return queue.isSuccess && queue.data.total > 0 ? <b>{queue.data.total}</b> : null;
}
function StudentCount({ id }: { id: number }) {
  const work = useWork(id);
  const count = work.isSuccess ? work.data.filter(isActiveWork).length : 0;
  return count > 0 ? <b>{count}</b> : null;
}
function NoticeDot() {
  const home = useHome();
  return home.isSuccess && home.data.unread > 0 ? (
    <span className="notice-dot" aria-label={'Непрочитанных уведомлений: ' + home.data.unread} />
  ) : null;
}
function activeSection(section: string, teacher: boolean) {
  if (section === 'lesson') return 'calendar';
  if (section === 'student' || (teacher && ['progress', 'words'].includes(section))) return 'students';
  if (['work', 'progress', 'practice', 'bookmarks'].includes(section)) return 'works';
  if (section === 'quick') return 'words';
  if (teacher && section === 'connections') return 'drafts';
  return section;
}
export function Header({ section, changed }: { section: string; changed: () => void }) {
  const user = useAccount();
  const teacher = user.role === 'teacher';
  const { name, mascot } = useStudio();
  const messenger = 'messenger_url' in user ? safeUrl(user.messenger_url) : undefined;
  const room = section === 'lesson' || section === 'work';
  const current = activeSection(section, teacher);
  const entries = [
    { to: 'today', label: 'Сегодня', Icon: House },
    ...(teacher ? [{ to: 'students', label: 'Ученики', Icon: UsersRound }] : []),
    { to: 'calendar', label: teacher ? 'Календарь' : 'Уроки', Icon: CalendarDays },
    { to: 'works', label: teacher ? 'Проверка' : 'Мои работы', Icon: NotebookPen },
    teacher
      ? { to: 'drafts', label: 'Материалы', Icon: Files }
      : { to: 'words', label: 'Словарь', Icon: BookMarked },
  ];
  const title =
    entries.find((x) => x.to === current)?.label ??
    ({ settings: 'Настройки', inbox: 'Уведомления', billing: 'Оплата' } as Record<string, string>)[
      section
    ] ??
    'Студия';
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
        <a className="studio-brand" href="#today">
          <img src={book} alt="" width="36" height="36" />
          <span>{name || 'DiLMS'}</span>
        </a>
        <nav
          className="studio-nav"
          aria-label="Основное меню"
          data-today={current === 'today' || undefined}
        >
          {entries.map(({ to, label, Icon }) => (
            <a
              key={to}
              href={'#' + to}
              aria-current={current === to ? 'page' : undefined}
              aria-label={label}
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
          {mascot && <Panda role={teacher ? 'teacher' : 'student'} />}
        </nav>
        <div className="studio-actions">
          <a
            href="#inbox"
            title="Уведомления"
            aria-label="Уведомления"
            aria-current={section === 'inbox' ? 'page' : undefined}
          >
            <Bell size={18} />
            {!room && <NoticeDot />}
          </a>
          {messenger && (
            <a
              className="studio-contact"
              href={messenger}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Написать преподавателю"
            >
              <MessageCircleMore size={19} />
            </a>
          )}
          <a
            href="#settings"
            title="Настройки"
            aria-label="Настройки"
            aria-current={section === 'settings' ? 'page' : undefined}
          >
            <span>{user.name}</span>
            <Settings size={19} />
          </a>
          <Form
            label={<LogOut aria-label="Выйти" size={18} />}
            secondary
            refresh={false}
            run={async () => {
              if (!canLeave()) return;
              await logout();
              changed();
            }}
          />
        </div>
      </div>
    </header>
  );
}
