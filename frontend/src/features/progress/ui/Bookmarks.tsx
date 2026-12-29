import { tr } from '../../../shared/i18n';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Dialog } from '../../../shared/ui/Dialog';
import { ArrowUpRight, BookmarkPlus, Eye, Highlighter, LockKeyhole, RefreshCw } from 'lucide-react';
import {
  api,
  collectPage,
  read,
  RequestError,
  withKey,
  type Body,
  type Read,
} from '../../../shared/api/client';
import { useAccount, useRead } from '../../../shared/api/queries';
import { Empty, Form, kindName, Note, Remote } from '../../../shared/ui';
import { toast } from '../../../shared/ui/toast';

type Passage = { block_revision_id: number; fragment: string };
type Item = Read<'/api/v2/students/{student_id}/bookmarks'>['items'][number];
const messages = {
  saved: tr('Сохранено в «На потом». Видно только вам.'),
  existing: tr('Уже есть в «На потом».'),
};
type SaveResult = keyof typeof messages;
const limit = 500;

async function saveBookmark(body: Body<'/api/v2/bookmarks'>, key: string): Promise<SaveResult> {
  try {
    await api.POST('/api/v2/bookmarks', { headers: withKey(key), body });
    return 'saved';
  } catch (error) {
    // An existing bookmark may already be shared. Don't claim it is private.
    if (error instanceof RequestError && error.status === 409 && error.code === 'bookmark.exists')
      return 'existing';
    throw error;
  }
}

function SaveSource({ body }: { body: Body<'/api/v2/bookmarks'> }) {
  const [result, setResult] = useState<SaveResult>('saved');
  return (
    <Form
      secondary
      label={
        <>
          <BookmarkPlus size={17} aria-hidden /> {body.entry_id ? tr('В закладки') : tr('На потом')}
        </>
      }
      success={messages[result]}
      run={async (_, key) => setResult(await saveBookmark(body, key))}
    />
  );
}

function FragmentPicker({
  prompt,
  save,
  cancel,
}: {
  prompt: string;
  save: (fragment: string, key: string) => Promise<void>;
  cancel: () => void;
}) {
  const words = useMemo(() => Array.from(prompt.matchAll(/\S+/gu)), [prompt]);
  const [anchor, setAnchor] = useState<RegExpExecArray>();
  const [range, setRange] = useState<{ start: number; end: number }>();
  const [edited, setEdited] = useState(() =>
    Array.from(prompt.trim()).length <= limit ? prompt.trim() : '',
  );
  const text = range ? prompt.slice(range.start, range.end) : edited;
  const fragment = text.trim();
  const invalid =
    Array.from(fragment).length > limit
      ? tr('Выберите не больше 500 символов.')
      : !prompt.includes(fragment)
        ? tr('Фрагмент должен точно совпадать с текстом задания.')
        : '';

  function choose(word: RegExpExecArray) {
    const other = anchor ?? word;
    // Use source offsets so punctuation and whitespace survive selection in either direction.
    setRange({
      start: Math.min(word.index, other.index),
      end: Math.max(word.index + word[0].length, other.index + other[0].length),
    });
    setAnchor(anchor ? undefined : word);
  }

  return (
    <Form
      label={tr('Сохранить фрагмент')}
      disabled={!fragment || !!invalid}
      commandScope={fragment}
      track={false}
      run={(_, key) => save(fragment, key)}
      actions={
        <button type="button" className="quiet" onClick={cancel}>
          {tr('Отмена')}
        </button>
      }
    >
      <p>
        {tr('Нажмите на одно слово или на первое и последнее слова фразы. Текст можно уточнить ниже.')}
      </p>
      <div
        role="group"
        aria-label={tr('Слова задания')}
        className="inline"
        style={{
          maxHeight: '34dvh',
          overflow: 'auto',
          overscrollBehavior: 'contain',
          gap: 'var(--space-1)',
          padding: 'var(--space-2)',
        }}
      >
        {words.map((word) => {
          const selected = !!range && word.index >= range.start && word.index < range.end;
          return (
            <button
              type="button"
              key={word.index}
              className={selected ? '' : 'quiet'}
              style={{ paddingInline: 'var(--space-2)', minWidth: 'min(100%, var(--target))' }}
              aria-pressed={selected}
              onClick={() => choose(word)}
            >
              {word[0]}
            </button>
          );
        })}
      </div>
      <Note
        name="fragment"
        label={tr('Выбранный фрагмент')}
        placeholder={tr('До 500 символов')}
        rows={3}
        value={text}
        aria-invalid={!!invalid}
        onChange={(event) => {
          setAnchor(undefined);
          setRange(undefined);
          setEdited(event.currentTarget.value);
        }}
      />
      {invalid && (
        <p role="alert" className="problem">
          {invalid}
        </p>
      )}
    </Form>
  );
}

function PassageBookmark({ student_id, source }: { student_id: number; source: Passage }) {
  const [state, setState] = useState<'closed' | 'open' | 'saving' | SaveResult>('closed');
  const trigger = useRef<HTMLButtonElement>(null);
  const open = state === 'open' || state === 'saving';
  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    if (!open && wasOpen.current && document.activeElement === document.body) trigger.current?.focus();
    wasOpen.current = open;
  }, [open]);
  const close = () => setState('closed');
  return (
    <div className="stack">
      <div className="inline">
        <SaveSource body={{ student_id, block_revision_id: source.block_revision_id, fragment: '' }} />
        <button
          type="button"
          className="link"
          aria-haspopup="dialog"
          ref={trigger}
          aria-expanded={open}
          disabled={state === 'saving'}
          onClick={() => setState(open ? 'closed' : 'open')}
        >
          <Highlighter size={17} aria-hidden />
          {tr(' Выбрать фрагмент')}
        </button>
        {(state === 'saved' || state === 'existing') && <small role="status">{messages[state]}</small>}
      </div>
      {open && (
        <Dialog title={tr('Фрагмент задания')} onClose={close} busy={state === 'saving'}>
          <FragmentPicker
            prompt={source.fragment}
            cancel={close}
            save={async (fragment, key) => {
              setState('saving');
              try {
                setState(
                  await saveBookmark(
                    { student_id, block_revision_id: source.block_revision_id, fragment },
                    key,
                  ),
                );
              } catch (error) {
                setState('open');
                throw error;
              }
            }}
          />
        </Dialog>
      )}
    </div>
  );
}

export function Bookmark({
  student_id,
  source,
}: {
  student_id: number;
  source: { entry_id: number } | Passage;
}) {
  if ('block_revision_id' in source)
    return source.fragment.trim() ? (
      <PassageBookmark key={source.block_revision_id} student_id={student_id} source={source} />
    ) : null;
  return (
    <SaveSource key={source.entry_id} body={{ student_id, fragment: '', entry_id: source.entry_id }} />
  );
}

function BookmarkRow({
  item,
  teacher_id,
  student_id,
  teacher,
}: {
  item: Item;
  teacher_id: number;
  student_id: number;
  teacher: boolean;
}) {
  const path = { bookmark_id: item.id };
  const visible = 'shared' in item;
  const share = visible && !item.shared;
  const href = !visible
    ? null
    : item.entry_id
      ? '#words/' + student_id + '/' + item.entry_id
      : item.lesson_id && item.block_id
        ? '#lesson/' + item.lesson_id + '/' + item.block_id
        : null;
  const version = [item.version, visible ? item.source_version : 'hidden'].join('/');
  return (
    <article className="row">
      <div className="stack">
        {visible ? (
          <>
            <div className="inline between">
              <strong>
                {item.entry_id
                  ? tr('Слово')
                  : [
                      item.is_fragment ? tr('Фрагмент') : tr('Задание'),
                      item.kind && kindName(item.kind),
                      item.lesson_title,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
              </strong>
              {!teacher && (
                <span className="badge inline">
                  {item.shared ? <Eye size={16} aria-hidden /> : <LockKeyhole size={16} aria-hidden />}
                  {item.shared ? tr('Видно преподавателю') : tr('Только мне')}
                </span>
              )}
            </div>
            <p className="answer" dir="auto">
              {item.fragment}
            </p>
          </>
        ) : (
          <>
            <strong>{tr('Источник недоступен')}</strong>
            <small>{tr('Если вы открывали доступ преподавателю, его можно отозвать.')}</small>
          </>
        )}
        <div className="inline between">
          {visible && href && (
            <a className="inline" href={href} style={{ minHeight: 'var(--target)' }}>
              {item.entry_id ? tr('К слову') : tr('К заданию')} <ArrowUpRight size={17} aria-hidden />
            </a>
          )}
          {!teacher && (
            <div className="inline">
              <Form
                secondary
                label={share ? tr('Обсудить с преподавателем') : tr('Отозвать доступ')}
                success={visible ? false : tr('Доступ отозван')}
                commandScope={share ? teacher_id + '/' + version : 'revoke'}
                run={async () => {
                  await api.PATCH('/api/v2/bookmarks/{bookmark_id}', {
                    params: { path },
                    body: {
                      expected_version: item.version,
                      shared: share,
                      ...(share
                        ? { recipient_id: teacher_id, source_version: item.source_version }
                        : {}),
                    },
                  });
                  if (visible)
                    toast(
                      share
                        ? tr('Преподаватель видит закладку в разделе «На потом».')
                        : tr('Доступ преподавателя отозван.'),
                    );
                }}
              />
              <Form
                secondary
                label={tr('Удалить закладку')}
                confirm={tr('Удалить закладку из «На потом»? Исходный материал сохранится.')}
                version={version}
                commandScope={version}
                run={async () => {
                  await api.DELETE('/api/v2/bookmarks/{bookmark_id}', {
                    params: { path, query: { expected_version: item.version } },
                  });
                  toast(tr('Закладка удалена.'));
                }}
              />
            </div>
          )}
        </div>
      </div>
    </article>
  );
}

export function Bookmarks({ student_id }: { student_id: number }) {
  const user = useAccount();
  const teacher = user.role === 'teacher';
  const allowed = teacher || (user.role === 'student' && user.student_id === student_id);
  const query = useRead(
    ['bookmarks', student_id],
    (signal) =>
      collectPage((cursor) =>
        read(
          api.GET('/api/v2/students/{student_id}/bookmarks', {
            signal,
            params: { path: { student_id }, query: cursor ? { cursor } : {} },
          }),
        ),
      ),
    5000,
    allowed,
  );
  if (!allowed) return <Empty>{tr('Закладки недоступны.')}</Empty>;
  return (
    <section className="paper stack">
      <div className="inline between">
        <h2 style={{ flex: 1 }}>{teacher ? tr('Предложено к обсуждению') : tr('Мои закладки')}</h2>
        <button
          type="button"
          className="quiet"
          aria-label={tr('Обновить закладки')}
          title={tr('Обновить закладки')}
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          <RefreshCw size={17} aria-hidden />
        </button>
      </div>
      {teacher && <p>{tr('Здесь только те закладки, которые ученик предложил обсудить.')}</p>}
      <Remote query={query}>
        {({ items, teacher_id }) => {
          // A failed refresh cannot confirm that shared content is still available.
          if (query.isError) return null;
          if (teacher && teacher_id !== user.id) return <p role="alert">{tr('Закладки недоступны.')}</p>;
          const rows = teacher ? items.filter((item) => 'shared' in item && item.shared) : items;
          return rows.length ? (
            rows.map((item) => (
              <BookmarkRow
                student_id={student_id}
                key={item.id}
                item={item}
                teacher={teacher}
                teacher_id={teacher_id}
              />
            ))
          ) : teacher ? (
            <p>{tr('Пока нет закладок для обсуждения.')}</p>
          ) : (
            <div>
              <strong>{tr('Нет закладок')}</strong>
              <p>
                {tr(
                  'В словаре нажмите «В закладки». В уроке нажмите «На потом», чтобы сохранить задание целиком, или «Выбрать фрагмент», чтобы сохранить часть текста.',
                )}
              </p>
            </div>
          );
        }}
      </Remote>
    </section>
  );
}
