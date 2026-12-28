import { useState } from 'react';
import { Check, ChevronRight, ExternalLink } from 'lucide-react';
import { api, read, collect, withKey, type Read } from '../../../shared/api/client';
import { useAccount, useRead, useRefresh, type Profile } from '../../../shared/api/queries';
import { dateLabel } from '../../../shared/lib/time';
import { Remote, Empty } from '../../../shared/ui';
import { toast } from '../../../shared/ui/toast';
import './notices.css';

type Notice = Read<'/api/v2/notifications'>['items'][number];

export function useHome() {
  return useRead(['home'], (signal) => read(api.GET('/api/v2/home', { signal })), 30000);
}
function target(item: Notice, user: Profile) {
  if (item.kind === 'report' && user.role === 'student') {
    const month = item.report_month;
    return user.student_id && month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)
      ? '#progress/' + user.student_id + '/' + month
      : '#progress';
  }
  if (item.kind === 'balance' && user.role === 'teacher' && item.student_id)
    return '#billing/' + item.student_id;
  if (!item.lesson_id) return;
  return item.block_id ? '#work/' + item.lesson_id + '/' + item.block_id : '#lesson/' + item.lesson_id;
}

function useMarkRead() {
  const refresh = useRefresh();
  const [pending, setPending] = useState(false);
  async function mark(items: Notice[]) {
    const keys = items.filter((item) => !item.read).map((item) => item.key);
    if (!keys.length) return;
    setPending(true);
    try {
      // The API accepts at most 100 receipts per command. Refresh even after a partial failure.
      for (let offset = 0; offset < keys.length; offset += 100) {
        await api.POST('/api/v2/notifications/read', {
          headers: withKey(crypto.randomUUID()),
          body: { keys: keys.slice(offset, offset + 100) },
        });
      }
    } finally {
      await Promise.all([refresh('home'), refresh('notifications')]);
      setPending(false);
    }
  }
  return { mark, pending };
}
type Options = { close?: (() => void) | undefined; inRoom?: boolean | undefined };
function NoticeRow({ item, close, inRoom, archive }: Options & { item: Notice; archive?: boolean }) {
  const user = useAccount();
  const href = target(item, user);
  const { mark, pending } = useMarkRead();
  const detail = [
    user.role === 'teacher' && item.student_name,
    item.starts_at && dateLabel(item.starts_at, user.timezone),
    item.due &&
      (user.role === 'teacher' ? 'Срок сдачи · ' : 'Сдать до ') +
        new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(
          new Date(item.due),
        ),
  ]
    .filter(Boolean)
    .join(' · ');
  function readOne() {
    void mark([item]).catch(() => toast('Не удалось отметить уведомление прочитанным.'));
  }
  const text = (
    <span className="notice-text">
      <strong>{item.title}</strong>
      {detail && <small>{detail}</small>}
    </span>
  );
  const Icon = inRoom ? ExternalLink : ChevronRight;
  return (
    <div className="notice-entry" data-unread={!item.read || undefined}>
      {href ? (
        <a
          href={href}
          target={inRoom ? '_blank' : undefined}
          rel={inRoom ? 'noopener noreferrer' : undefined}
          title={inRoom ? 'Открыть в новой вкладке' : undefined}
          onClick={() => {
            close?.();
            readOne();
          }}
        >
          {text}
          <Icon size={16} aria-hidden />
        </a>
      ) : (
        text
      )}
      {!item.read && (!href || archive) && (
        <button className="quiet" disabled={pending} onClick={readOne}>
          <Check size={16} aria-hidden /> Прочитано
        </button>
      )}
    </div>
  );
}
export function NoticeList({ close, inRoom }: Options) {
  const query = useRead(
    ['notifications'],
    (signal) =>
      collect((cursor) =>
        read(api.GET('/api/v2/notifications', { signal, params: { query: cursor ? { cursor } : {} } })),
      ),
    30_000,
  );
  const { mark, pending } = useMarkRead();
  const [failed, setFailed] = useState(false);
  return (
    <Remote query={query}>
      {(items) => {
        const unread = items.filter((item) => !item.read);
        if (!items.length) return <Empty>Пока нет уведомлений</Empty>;
        return (
          <>
            <div className="inline between notice-actions">
              <small role="status">Непрочитанные · {unread.length}</small>
              {!!unread.length && (
                <button
                  className="link"
                  disabled={pending}
                  onClick={() => {
                    setFailed(false);
                    void mark(unread).catch(() => setFailed(true));
                  }}
                >
                  {pending ? 'Отмечаем…' : 'Прочитать все'}
                </button>
              )}
            </div>
            {failed && (
              <p className="problem" role="alert">
                Не удалось отметить все уведомления. Проверьте список и повторите.
              </p>
            )}
            <div className="notice-items">
              {items.map((item) => (
                <NoticeRow key={item.key} item={item} close={close} inRoom={inRoom} archive={!close} />
              ))}
            </div>
          </>
        );
      }}
    </Remote>
  );
}
export function Inbox() {
  return (
    <main className="stack">
      <h1>Уведомления</h1>
      <section className="paper">
        <NoticeList />
      </section>
    </main>
  );
}
export function Summary() {
  const home = useHome();
  return (
    <Remote query={home}>
      {(data) => (
        <section className="paper stack">
          <div className="inline between">
            <h2>Уведомления · {data.unread}</h2>
            <a href="#inbox">Все уведомления →</a>
          </div>
          {data.notifications
            .filter((item) => !item.read)
            .slice(0, 3)
            .map((item) => (
              <NoticeRow key={item.key} item={item} />
            ))}
        </section>
      )}
    </Remote>
  );
}
