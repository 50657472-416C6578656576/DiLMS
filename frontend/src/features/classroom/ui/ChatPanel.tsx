import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowDown } from 'lucide-react';
import { api, read, withKey } from '../../../shared/api/client';
import { useAccount, useRead, useScope } from '../../../shared/api/queries';
import { Empty, Form, Note, Remote, value } from '../../../shared/ui';
import { messages, prependPage, type Chat, type Live } from '../model/updates';
import './ChatPanel.css';

type Props = { room: Live; connected: boolean; visible: boolean };

export function ChatPanel({ room, connected, visible }: Props) {
  const client = useQueryClient();
  const lesson_id = room.lesson.id;
  const key = ['lesson', lesson_id, 'chat', room.classroom.epoch];
  const full = [...useScope(), ...key];
  const chat = useRead(
    key,
    (signal) => messages(lesson_id, signal, () => client.getQueryData<Chat>(full)),
    connected ? 20000 : 2000,
  );
  async function older(before: number) {
    const page = await read(
      api.GET('/api/v2/lessons/{lesson_id}/chat', {
        params: { path: { lesson_id }, query: { before } },
      }),
    );
    client.setQueryData<Chat>(full, (latest) =>
      latest?.before === before ? prependPage(latest, page) : latest,
    );
  }
  return (
    <Remote query={chat}>
      {(data) => <History room={room} visible={visible} data={data} older={older} />}
    </Remote>
  );
}

function History({
  room,
  data,
  visible,
  older,
}: Pick<Props, 'room' | 'visible'> & { data: Chat; older: (before: number) => Promise<void> }) {
  const {
    lesson: { id: lesson_id },
    role: expected_role,
    classroom: { epoch, open },
  } = room;
  const { timezone } = useAccount();
  const time = useMemo(
    () =>
      new Intl.DateTimeFormat('ru-RU', {
        timeZone: timezone,
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      }),
    [timezone],
  );
  const [canSend, setCanSend] = useState(false);
  const [away, setAway] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const anchor = useRef<{ row: HTMLElement; offset: number } | null>(null);
  const { before, items } = data;

  function latest() {
    anchor.current = null;
    setAway(false);
    const box = viewport.current;
    if (box) box.scrollTop = box.scrollHeight;
  }

  function remember(box: HTMLElement) {
    if (!box.clientHeight) return;
    if (box.scrollHeight - box.clientHeight - box.scrollTop < 32) {
      anchor.current = null;
      setAway(false);
      return;
    }
    // Anchor the first visible message, including partially visible text.
    const rows = box.children;
    let first = 0;
    let last = rows.length - 1;
    while (first < last) {
      const mid = Math.floor((first + last) / 2);
      const row = rows[mid] as HTMLElement;
      if (row.offsetTop + row.offsetHeight <= box.scrollTop) first = mid + 1;
      else last = mid;
    }
    const row = rows[first];
    if (row instanceof HTMLElement) {
      anchor.current = { row, offset: row.offsetTop - box.scrollTop };
      setAway(true);
    }
  }

  useLayoutEffect(() => {
    const box = viewport.current;
    if (!visible || !box) return;
    const restore = () => {
      if (!box.clientHeight) return;
      const saved = anchor.current;
      box.scrollTop = saved ? saved.row.offsetTop - saved.offset : box.scrollHeight;
    };
    restore();
    if (!window.ResizeObserver) return;
    const observer = new ResizeObserver(restore);
    observer.observe(box);
    return () => observer.disconnect();
  }, [items, visible]);

  return (
    <section className="stack lesson-chat" aria-label="Чат занятия">
      {before !== null && <Form secondary refresh={false} label="Раньше" run={() => older(before)} />}
      <div
        className="chat stack"
        ref={viewport}
        role="log"
        aria-label="Сообщения"
        tabIndex={0}
        onScroll={(event) => remember(event.currentTarget)}
      >
        {!items.length && <Empty>Пока нет сообщений</Empty>}
        {items.map((item) =>
          before !== null && item.id < before ? null : (
            <div className={'bubble ' + (item.mine ? 'mine' : '')} key={item.id}>
              <small>
                {item.mine ? 'Вы' : expected_role === 'student' ? 'Преподаватель' : 'Ученик'}
                {' · '}
                <time dateTime={item.created_at}>{time.format(new Date(item.created_at))}</time>
              </small>
              <p className="answer" dir="auto">
                {item.text ?? 'Сообщение удалено'}
              </p>
              {open && item.text && (item.mine || expected_role === 'teacher') && (
                <Form
                  secondary
                  label="Удалить сообщение"
                  confirm="Удалить сообщение у обоих участников?"
                  run={(_, key) =>
                    api.POST('/api/v2/lessons/{lesson_id}/chat/{message_id}/delete', {
                      params: { path: { lesson_id, message_id: item.id } },
                      headers: withKey(key),
                      body: { epoch, expected_role },
                    })
                  }
                />
              )}
            </div>
          ),
        )}
      </div>
      {away && (
        <button type="button" className="quiet chat-latest" onClick={latest}>
          <ArrowDown size={16} aria-hidden /> К последним сообщениям
        </button>
      )}
      {open && (
        <Form
          reset
          version={epoch}
          label="Отправить"
          success={false}
          disabled={!canSend}
          run={async (form, key) => {
            await api.POST('/api/v2/lessons/{lesson_id}/chat', {
              params: { path: { lesson_id } },
              headers: withKey(key),
              body: { epoch, expected_role, text: value(form, 'text') },
            });
            setCanSend(false);
            latest();
          }}
        >
          <Note
            name="text"
            label="Сообщение"
            rows={2}
            autoComplete="off"
            maxLength={2000}
            required
            aria-keyshortcuts="Control+Enter Meta+Enter"
            onChange={(event) => setCanSend(/[^\p{C}\s]/u.test(event.currentTarget.value))}
            onKeyDown={(event) => {
              if (
                event.key === 'Enter' &&
                (event.ctrlKey || event.metaKey) &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                if (canSend) event.currentTarget.form?.requestSubmit();
              }
            }}
          />
          <small>Отправить можно и с клавиатуры — Ctrl + Enter или ⌘ + Enter.</small>
        </Form>
      )}
    </section>
  );
}
