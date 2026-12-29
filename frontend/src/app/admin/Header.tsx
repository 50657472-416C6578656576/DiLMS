import { tr } from '../../shared/i18n';
import { useEffect } from 'react';
import { Files, LayoutDashboard, LogOut, Plug } from 'lucide-react';
import { ChangePassword, logout } from '../../features/identity';
import type { Session } from '../../shared/api/queries';
import { canLeave } from '../../shared/lib/navigation';
import { Form } from '../../shared/ui';
import { Panda } from '../shell/Panda';
import book from '../shell/book.svg';
import './admin.css';

const links = [
  { to: 'today', label: tr('Обзор'), short: tr('Обзор'), Icon: LayoutDashboard },
  { to: 'connections', label: tr('Подключения MCP'), short: 'MCP', Icon: Plug },
  { to: 'drafts', label: tr('Материалы из чата'), short: tr('Материалы'), Icon: Files },
];

export function adminPage(section: string) {
  return section === 'connections' || section === 'drafts' || section === 'settings' ? section : 'today';
}

export function AdminHeader({
  section,
  session,
  changed,
  passwordChanged,
}: {
  section: string;
  session: Session;
  changed: () => void;
  passwordChanged: () => Promise<void>;
}) {
  const page = adminPage(section);
  const title =
    page === 'settings'
      ? tr('Смена пароля')
      : page === 'today'
        ? tr('Техническая панель')
        : links.find((link) => link.to === page)?.label;
  const name = session.name || 'DiLMS';
  useEffect(() => {
    const initial = document.title;
    document.title = title + ' · ' + name;
    return () => {
      document.title = initial;
    };
  }, [title, name]);
  return (
    <header className="top admin-top">
      <div className="bar">
        <a className="brand" href="#today" title={name}>
          <img width="35" height="35" alt="" src={book} />
          <span>{name}</span>
        </a>
        <nav aria-label={tr('Разделы технической панели')}>
          {links.map(({ to, label, short, Icon }) => (
            <a
              key={to}
              href={'#' + to}
              aria-label={label}
              aria-current={page === to ? 'page' : undefined}
            >
              <Icon size={18} />
              <span>{label}</span>
              <span className="admin-short">{short}</span>
            </a>
          ))}
        </nav>
        {session.mascot && <Panda role="admin" />}
        <ChangePassword key={section} passwordChanged={passwordChanged} direct={page === 'settings'} />
        <Form
          label={
            <>
              <LogOut size={18} />
              {tr('Выйти')}
            </>
          }
          secondary
          refresh={false}
          run={async () => {
            if (!canLeave()) return;
            await logout();
            changed();
          }}
        />
      </div>
    </header>
  );
}
