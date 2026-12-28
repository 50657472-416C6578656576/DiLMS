import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Dialog } from '../../../shared/ui/Dialog';
import { BookmarkPlus, Eye, LockKeyhole } from 'lucide-react';
import { api, collectPage, read, withKey, type Read } from '../../../shared/api/client';
import { useAccount, useRead } from '../../../shared/api/queries';
import { Empty, Form, Note, Remote } from '../../../shared/ui';

type Passage = { block_revision_id: number; fragment: string };
type Item = Read<'/api/v2/students/{student_id}/bookmarks'>['items'][number];
const saved = 'Сохранено в «На потом». Видно только вам.';
const limit = 500;

function FragmentPicker({
  prompt,
  save,
}: {
  prompt: string;
  save: (fragment: string, key: string) => Promise<void>;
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
      ? 'Выберите не больше 500 символов.'
      : !prompt.includes(fragment)
        ? 'Фрагмент должен точно совпадать с текстом задания.'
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
      label="Сохранить фрагмент"
      disabled={!fragment || !!invalid}
      commandScope={fragment}
      track={false}
      run={(_, key) => save(fragment, key)}
    >
      <p>Нажмите на одно слово или на первое и последнее слова фразы. Текст можно уточнить ниже.</p>
      <div
        role="group"
        aria-label="Слова задания"
        className="inline"
        style={{
          maxHeight: '34dvh',
          overflow: 'auto',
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
        label="Выбранный фрагмент"
        placeholder="До 500 символов"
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
  const [state, setState] = useState<'closed' | 'open' | 'saving' | 'saved'>('closed');
  const trigger = useRef<HTMLButtonElement>(null);
  const open = state === 'open' || state === 'saving';
  useLayoutEffect(() => {
    if (state === 'saved' && document.activeElement === document.body) trigger.current?.focus();
  }, [state]);
  return (
    <div className="stack">
      <div className="inline">
        <Form
          secondary
          label={
            <>
              <BookmarkPlus size={17} /> На потом
            </>
          }
          success={saved}
          run={(_, key) =>
            api.POST('/api/v2/bookmarks', {
              headers: withKey(key),
              body: { student_id, block_revision_id: source.block_revision_id, fragment: '' },
            })
          }
        />
        <button
          type="button"
          className="link"
          aria-haspopup="dialog"
          ref={trigger}
          aria-expanded={open}
          disabled={state === 'saving'}
          onClick={() => setState(open ? 'closed' : 'open')}
        >
          Выбрать фрагмент
        </button>
        {state === 'saved' && <small role="status">{saved}</small>}
      </div>
      {open && (
        <Dialog title="Фрагмент задания" onClose={() => setState('closed')} busy={state === 'saving'}>
          <FragmentPicker
            prompt={source.fragment}
            save={async (fragment, key) => {
              setState('saving');
              try {
                await api.POST('/api/v2/bookmarks', {
                  headers: withKey(key),
                  body: { student_id, block_revision_id: source.block_revision_id, fragment },
                });
                setState('saved');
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
    <Form
      secondary
      label="В закладки"
      success={saved}
      run={(_, key) =>
        api.POST('/api/v2/bookmarks', {
          headers: withKey(key),
          body: { student_id, fragment: '', entry_id: source.entry_id },
        })
      }
    />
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
  return (
    <article className="row">
      <div className="stack">
        {visible ? (
          <>
            {!teacher && (
              <div className="inline">
                <span className="badge inline">
                  {item.shared ? <Eye size={16} /> : <LockKeyhole size={16} />}
                  {item.shared ? 'Видно преподавателю' : 'Только мне'}
                </span>
                <small>{item.entry_id == null ? 'Фрагмент урока' : 'Словарь'}</small>
              </div>
            )}
            <p className="answer">{item.fragment}</p>
            {item.entry_id && <a href={'#words/' + student_id + '/' + item.entry_id}>К слову</a>}
            {item.lesson_id && item.block_id && (
              <a href={'#lesson/' + item.lesson_id + '/' + item.block_id}>К заданию</a>
            )}
          </>
        ) : (
          <>
            <strong>Источник недоступен</strong>
            <small>Если вы открывали доступ преподавателю, его можно отозвать.</small>
          </>
        )}
        {!teacher && (
          <div className="inline">
            <Form
              secondary
              label={share ? 'Обсудить с преподавателем' : 'Отозвать доступ'}
              success={visible ? false : 'Доступ отозван'}
              commandScope={share ? teacher_id + '/' + item.source_version : 'revoke'}
              run={() =>
                api.PATCH('/api/v2/bookmarks/{bookmark_id}', {
                  params: { path },
                  body: {
                    expected_version: item.version,
                    shared: share,
                    ...(share ? { recipient_id: teacher_id, source_version: item.source_version } : {}),
                  },
                })
              }
            />
            <Form
              secondary
              label="Удалить закладку"
              confirm="Удалить закладку из «На потом»?"
              run={() =>
                api.DELETE('/api/v2/bookmarks/{bookmark_id}', {
                  params: { path, query: { expected_version: item.version } },
                })
              }
            />
          </div>
        )}
      </div>
    </article>
  );
}

export function Bookmarks({ student_id }: { student_id: number }) {
  const teacher = useAccount().role === 'teacher';
  const query = useRead(['bookmarks', student_id], (signal) =>
    collectPage((cursor) =>
      read(
        api.GET('/api/v2/students/{student_id}/bookmarks', {
          signal,
          params: { path: { student_id }, query: cursor ? { cursor } : {} },
        }),
      ),
    ),
  );
  return (
    <section className="paper stack">
      <h2>{teacher ? 'Предложено к обсуждению' : 'Мои закладки'}</h2>
      <Remote query={query}>
        {({ items, teacher_id }) => {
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
          ) : (
            <Empty>Нет закладок</Empty>
          );
        }}
      </Remote>
    </section>
  );
}
