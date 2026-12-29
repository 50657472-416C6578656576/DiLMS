import { locale, tr } from '../../../shared/i18n';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, ChevronRight, ExternalLink } from 'lucide-react';
import { api, read, collect, withKey, type Read } from '../../../shared/api/client';
import {
  availableData,
  useAccount,
  useRead,
  useRefresh,
  useScope,
  type Profile,
} from '../../../shared/api/queries';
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
  const client = useQueryClient();
  const listKey = [...useScope(), 'notifications'];
  const [pending, setPending] = useState<string>();
  async function mark(items: Notice[], all = false) {
    const keys = items.filter((item) => !item.read).map((item) => item.key);
    if (!keys.length || pending === 'all' || pending === keys[0]) return;
    setPending(all ? 'all' : keys[0]);
    try {
      // The API accepts at most 100 receipts per command. Refresh even after a partial failure.
      for (let offset = 0; offset < keys.length; offset += 100) {
        const batch = keys.slice(offset, offset + 100);
        await api.POST('/api/v2/notifications/read', {
          headers: withKey(crypto.randomUUID()),
          body: { keys: batch },
        });
        // A failed refresh must not put an acknowledged batch back into the retry.
        const state = client.getQueryState<Notice[]>(listKey);
        if (state && availableData(state)) {
          const confirmed = new Set(batch);
          client.setQueryData<Notice[]>(listKey, (rows) =>
            rows?.map((row) => (confirmed.has(row.key) ? { ...row, read: true } : row)),
          );
        }
      }
    } finally {
      await Promise.all([refresh('home'), refresh('notifications')]);
      setPending(undefined);
    }
  }
  return { mark, pending };
}
type Options = { close?: (() => void) | undefined; inRoom?: boolean | undefined };
function NoticeRow({
  item,
  close,
  inRoom,
  receipts: { mark, pending },
}: Options & { item: Notice; receipts: ReturnType<typeof useMarkRead> }) {
  const user = useAccount();
  const href = target(item, user);
  const [failed, setFailed] = useState(false);
  const balance = user.role === 'teacher' && item.kind === 'balance';
  const title = balance ? tr('Пора пополнить баланс') : item.title;
  const detail = [
    user.role === 'teacher' && item.student_name,
    balance && item.title,
    item.starts_at && dateLabel(item.starts_at, user.timezone),
    item.due &&
      (user.role === 'teacher' ? tr('Срок сдачи · ') : tr('Сдать до ')) +
        new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(
          new Date(item.due),
        ),
  ]
    .filter(Boolean)
    .join(' · ');
  function readOne() {
    setFailed(false);
    void mark([item]).catch(() => setFailed(true));
  }
  const text = (
    <span className="notice-text">
      <strong>{title}</strong>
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
          title={inRoom ? tr('Открыть в новой вкладке') : undefined}
          onClick={() => {
            close?.();
            void mark([item]).catch(() => toast(tr('Не удалось отметить уведомление прочитанным.')));
          }}
        >
          {text}
          <Icon size={16} aria-hidden />
        </a>
      ) : (
        text
      )}
      {!item.read && (
        <button
          type="button"
          className="quiet notice-read"
          title={tr('Отметить прочитанным')}
          aria-label={[tr('Отметить прочитанным'), title, detail].filter(Boolean).join(' · ')}
          disabled={!!pending}
          onClick={readOne}
        >
          <Check size={18} aria-hidden />
          {!close && tr('Прочитано')}
        </button>
      )}
      {!item.read && failed && (
        <div className="problem" role="alert">
          {tr('Не удалось отметить прочитанным.')}
          <button type="button" className="link" disabled={!!pending} onClick={readOne}>
            {tr('Повторить')}
          </button>
        </div>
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
  const receipts = useMarkRead();
  const [failed, setFailed] = useState(false);
  return (
    <Remote query={query}>
      {(items) => {
        const unread = items.filter((item) => !item.read);
        if (!items.length) return <Empty>{tr('Пока нет уведомлений')}</Empty>;
        return (
          <>
            <div className="inline between notice-actions">
              <small role="status">
                {tr('Непрочитанные · ')}
                {unread.length}
              </small>
              {!!unread.length && (
                <button
                  className="link"
                  disabled={!!receipts.pending}
                  onClick={() => {
                    setFailed(false);
                    void receipts.mark(unread, true).catch(() => setFailed(true));
                  }}
                >
                  {receipts.pending === 'all' ? tr('Отмечаем…') : tr('Прочитать все')}
                </button>
              )}
            </div>
            {failed && !!unread.length && (
              <p className="problem" role="alert">
                {tr('Не удалось отметить все уведомления. Проверьте список и повторите.')}
              </p>
            )}
            <div className="notice-items">
              {items.map((item) => (
                <NoticeRow
                  key={item.key}
                  item={item}
                  close={close}
                  inRoom={inRoom}
                  receipts={receipts}
                />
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
      <h1>{tr('Уведомления')}</h1>
      <section className="paper">
        <NoticeList />
      </section>
    </main>
  );
}
export function Summary() {
  const home = useHome();
  const receipts = useMarkRead();
  return (
    <Remote query={home}>
      {(data) => (
        <section className="paper stack">
          <div className="inline between">
            <h2>
              {tr('Уведомления · ')}
              {data.unread}
            </h2>
            <a href="#inbox">{tr('Все уведомления →')}</a>
          </div>
          {data.notifications
            .filter((item) => !item.read)
            .slice(0, 3)
            .map((item) => (
              <NoticeRow key={item.key} item={item} receipts={receipts} />
            ))}
        </section>
      )}
    </Remote>
  );
}
