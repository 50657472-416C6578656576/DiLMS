import { locale, tr } from '../../../shared/i18n';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowDown } from 'lucide-react';
import { api, read, RequestError, withKey } from '../../../shared/api/client';
import { useAccount, useRead, useScope } from '../../../shared/api/queries';
import { Empty, Form, Note, Remote, value } from '../../../shared/ui';
import { useWarnOnLeave } from '../../../shared/lib/navigation';
import { messages, prependPage, type Chat, type Live } from '../model/updates';
import './ChatPanel.css';

type Props = { room: Live; connected: boolean; visible: boolean };

export function LocalDraft({ text, discard }: { text: string; discard: () => void }) {
  return (
    <div className="stack">
      <Note label={tr('Черновик только у вас')} name="draft" readOnly value={text} />
      <small>{tr('Скопируйте текст до выхода из урока или повторного открытия класса.')}</small>
      <Form
        label={tr('Удалить черновик')}
        secondary
        refresh={false}
        confirm={tr('Удалить неотправленный текст?')}
        run={async () => discard()}
      />
    </div>
  );
}

export function ChatPanel({ room, connected, visible }: Props) {
  const [draft, setDraft] = useState('');
  useWarnOnLeave(!!draft);
  const client = useQueryClient();
  const lesson_id = room.lesson.id;
  const key = ['lesson', lesson_id, 'chat', room.classroom.epoch];
  const full = [...useScope(), ...key];
  const chat = useRead(
    key,
    async (signal) => {
      try {
        return await messages(lesson_id, signal, () => client.getQueryData<Chat>(full));
      } catch (error) {
        if (!(error instanceof RequestError) || error.code !== 'chat.reset') throw error;
        return messages(lesson_id, signal, () => undefined);
      }
    },
    connected ? 20000 : 2000,
  );
  async function older(before: number) {
    try {
      const page = await read(
        api.GET('/api/v2/lessons/{lesson_id}/chat', {
          params: { path: { lesson_id }, query: { before } },
        }),
      );
      client.setQueryData<Chat>(full, (latest) =>
        latest?.before === before ? prependPage(latest, page) : latest,
      );
    } catch (error) {
      // A denied history request also revokes the already displayed page.
      if (error instanceof RequestError && error.denied)
        await client.resetQueries({ queryKey: full, exact: true });
      throw error;
    }
  }
  return (
    <Remote query={chat}>
      {(data) => (
        <History
          room={room}
          visible={visible}
          data={data}
          older={older}
          draft={draft}
          setDraft={setDraft}
        />
      )}
    </Remote>
  );
}

function History({
  room,
  data,
  visible,
  older,
  draft,
  setDraft,
}: Pick<Props, 'room' | 'visible'> & {
  data: Chat;
  older: (before: number) => Promise<void>;
  draft: string;
  setDraft: (text: string) => void;
}) {
  const {
    lesson: { id: lesson_id },
    role: expected_role,
    classroom: { epoch, open },
  } = room;
  const { timezone } = useAccount();
  const time = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        timeZone: timezone,
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      }),
    [timezone],
  );
  const length = Array.from(draft).length;
  const canSend = length <= 2000 && /[^\p{C}\s]/u.test(draft);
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

  async function previous(cursor: number) {
    await older(cursor);
    // When the whole first page fits, following the bottom would hide the page just requested.
    const box = viewport.current;
    const row = box?.firstElementChild;
    if (box && !anchor.current && row instanceof HTMLElement) {
      anchor.current = { row, offset: Math.max(0, box.clientHeight - row.offsetHeight) };
      setAway(true);
    }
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
      if (saved && !box.contains(saved.row)) latest();
      else box.scrollTop = saved ? saved.row.offsetTop - saved.offset : box.scrollHeight;
    };
    restore();
    if (!window.ResizeObserver) return;
    const observer = new ResizeObserver(restore);
    observer.observe(box);
    return () => observer.disconnect();
  }, [items, visible]);

  return (
    <section className="stack lesson-chat" aria-label={tr('Чат занятия')}>
      {before !== null && (
        <Form secondary refresh={false} label={tr('Раньше')} run={() => previous(before)} />
      )}
      <div
        className="chat stack"
        ref={viewport}
        role="log"
        aria-label={tr('Сообщения')}
        tabIndex={0}
        onScroll={(event) => remember(event.currentTarget)}
      >
        {!items.length && <Empty>{tr('Пока нет сообщений')}</Empty>}
        {items.map((item) =>
          before !== null && item.id < before ? null : (
            <div className={'bubble ' + (item.mine ? 'mine' : '')} key={item.id}>
              <small>
                {item.mine ? tr('Вы') : expected_role === 'student' ? tr('Преподаватель') : tr('Ученик')}
                {' · '}
                <time dateTime={item.created_at}>{time.format(new Date(item.created_at))}</time>
              </small>
              <p className="answer" dir="auto">
                {item.text ?? tr('Сообщение удалено')}
              </p>
              {open && item.text && (item.mine || expected_role === 'teacher') && (
                <Form
                  secondary
                  label={tr('Удалить сообщение')}
                  version={item.revision}
                  confirm={tr('Удалить сообщение у обоих участников? Восстановить текст будет нельзя.')}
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
          <ArrowDown size={16} aria-hidden />
          {tr(' К последним сообщениям')}
        </button>
      )}
      {!open && draft && <LocalDraft text={draft} discard={() => setDraft('')} />}
      {open && (
        <Form
          track={false}
          reset
          version={epoch}
          label={tr('Отправить')}
          success={false}
          disabled={!canSend}
          run={async (form, key) => {
            await api.POST('/api/v2/lessons/{lesson_id}/chat', {
              params: { path: { lesson_id } },
              headers: withKey(key),
              body: { epoch, expected_role, text: value(form, 'text') },
            });
            setDraft('');
            latest();
          }}
        >
          <Note
            name="text"
            label={tr('Сообщение')}
            aria-label={tr('Сообщение')}
            rows={2}
            autoComplete="off"
            value={draft}
            aria-invalid={length > 2000}
            required
            aria-keyshortcuts="Control+Enter Meta+Enter"
            onChange={(event) => setDraft(event.currentTarget.value)}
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
          <div className="inline between">
            {length > 2000 ? (
              <small role="alert">
                {tr('В сообщении ')}
                {length}
                {tr(' символов. Максимум 2000.')}
              </small>
            ) : (
              <small>{length} / 2000</small>
            )}
            <small className="chat-shortcut">{tr('Отправить — Ctrl + Enter или ⌘ + Enter.')}</small>
          </div>
        </Form>
      )}
    </section>
  );
}
