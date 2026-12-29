import { language, tr } from '../../../shared/i18n';
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Archive, ArchiveRestore, BookOpen, Check, Pencil, Plus, Tag } from 'lucide-react';
import { api, collect, read } from '../../../shared/api/client';
import { useAccount, useRead } from '../../../shared/api/queries';
import { Empty, Form, Remote, value } from '../../../shared/ui';
import { ConfirmDialog } from '../../../shared/ui/Dialog';
import type { LessonSource } from './Filters';
import { Pronounce } from './Pronounce';
import { WordGuide } from './WordGuide';
import { AliasField, DefinitionField, ExampleField, MeaningFields, lines, meaning } from './WordFields';
import type { Entry } from './Words';

function History({ id }: { id: number }) {
  const query = useRead(['word-history', id], (signal) =>
    collect((cursor) =>
      read(
        api.GET('/api/v2/vocabulary/entries/{entry_id}/history', {
          signal,
          params: { path: { entry_id: id }, query: cursor ? { cursor } : {} },
        }),
      ),
    ),
  );
  return (
    <Remote query={query}>
      {(items) =>
        items.length ? (
          <div className="word-quotes" lang="en">
            {items.map((old) => (
              <p key={old.id}>{old.body}</p>
            ))}
          </div>
        ) : (
          <Empty>{tr('Нет прежних примеров')}</Empty>
        )
      }
    </Remote>
  );
}

function Examples({ examples, all }: { examples: string[]; all: boolean }) {
  const limit = all ? examples.length : 2;
  return (
    <div className="word-quotes" lang="en">
      {examples.slice(0, limit).map((text, i) => (
        <p key={i}>{text}</p>
      ))}
      {examples.length > limit && (
        <details>
          <summary lang={language}>
            {tr('Ещё примеры · ')}
            {examples.length - limit}
          </summary>
          {examples.slice(limit).map((text, i) => (
            <p key={i}>{text}</p>
          ))}
        </details>
      )}
    </div>
  );
}

const saveLabels = {
  meaning: tr('Сохранить изменения'),
  examples: tr('Сохранить примеры'),
  definition: tr('Сохранить определение'),
};
type Edit = keyof typeof saveLabels;

function patchFields(mode: Edit, data: FormData) {
  if (mode === 'examples') return { examples: lines(value(data, 'examples')) };
  if (mode === 'definition') return { definition: value(data, 'definition') };
  return meaning(data);
}

function EditWord({
  item,
  mode,
  dirty,
  setDirty,
  close,
}: {
  item: Entry;
  mode: Edit;
  dirty: boolean;
  setDirty: (next: boolean) => void;
  close: (saved: boolean) => void;
}) {
  const [discard, setDiscard] = useState(false);
  return (
    <div className="word-editor">
      <Form
        label={
          <>
            <Check size={17} aria-hidden />
            {saveLabels[mode]}
          </>
        }
        version={item.version}
        onDirtyChange={setDirty}
        disabled={!dirty}
        compare={
          <div>
            <p>
              {item.term} · {item.translation || tr('Без перевода')}
            </p>
            {mode === 'meaning' && <p>{[item.topic, ...item.aliases].filter(Boolean).join(' · ')}</p>}
            {mode === 'examples' && <p>{item.examples.join(' · ') || tr('Примеров пока нет.')}</p>}
            {mode === 'definition' && <p>{item.definition || tr('Определения пока нет.')}</p>}
          </div>
        }
        run={async (data) => {
          await api.PATCH('/api/v2/vocabulary/entries/{entry_id}', {
            params: { path: { entry_id: item.id } },
            body: { ...patchFields(mode, data), expected_version: item.version },
          });
          close(true);
        }}
        actions={
          <button
            type="button"
            className="link"
            onClick={() => (dirty ? setDiscard(true) : close(false))}
          >
            {tr('Отмена')}
          </button>
        }
      >
        {mode === 'meaning' && (
          <>
            <MeaningFields item={item} />
            <AliasField item={item} />
          </>
        )}
        {mode === 'definition' && <DefinitionField item={item} />}
        {mode === 'examples' && <ExampleField item={item} />}
      </Form>
      {discard && (
        <ConfirmDialog
          message={tr('Отменить несохранённые изменения в записи «{0}»?', item.term)}
          cancel={() => setDiscard(false)}
          accept={() => close(false)}
        />
      )}
    </div>
  );
}

export function WordCard({
  item,
  source,
  bookmark,
  visible = true,
  focused = false,
  searching = false,
  search,
  onRestored,
}: {
  item: Entry;
  source: LessonSource | undefined;
  bookmark?: ReactNode;
  visible?: boolean;
  focused?: boolean;
  searching?: boolean;
  search?: RefObject<HTMLInputElement | null>;
  onRestored?: () => void;
}) {
  const [dirty, setDirty] = useState(false);
  const [mode, setMode] = useState<Edit>();
  const [saved, setSaved] = useState(false);
  const [history, setHistory] = useState(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const card = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!focused) return;
    card.current?.focus({ preventScroll: true });
    card.current?.scrollIntoView?.({ block: 'center' });
  }, [focused]);
  useLayoutEffect(() => {
    if (mode || !trigger.current) return;
    if (trigger.current.isConnected) trigger.current.focus();
    else search?.current?.focus();
    trigger.current = null;
  }, [mode, search]);
  const teacher = useAccount().role === 'teacher';
  if (!visible && !mode) return null;
  const full = teacher || item.own;
  function edit(next: Edit, button: HTMLButtonElement) {
    trigger.current = button;
    setMode(next);
    setSaved(false);
  }
  return (
    <article
      ref={card}
      className="entry word-card"
      tabIndex={-1}
      aria-label={item.term}
      data-entry-id={item.id}
    >
      {!visible && (
        <small role="status">{tr('Редактируемое слово остаётся видимым вне подборки.')}</small>
      )}
      <div className="word-info">
        <div className="word-head">
          <div className="word-spoken voc-spoken">
            <h3 lang="en">{item.term}</h3>
            {mode !== 'meaning' && <Pronounce term={item.term} />}
          </div>
          {full && (
            <div className="word-controls">
              {!item.archived && (
                <button
                  type="button"
                  className="quiet"
                  title={tr('Изменить слово')}
                  aria-label={tr('Изменить слово')}
                  disabled={!!mode}
                  onClick={(event) => edit('meaning', event.currentTarget)}
                >
                  <Pencil size={17} aria-hidden />
                </button>
              )}
              <Form
                secondary
                label={
                  item.archived ? (
                    <>
                      <ArchiveRestore size={17} aria-hidden />
                      {tr('Восстановить')}
                    </>
                  ) : (
                    <span className="word-archive-icon" title={tr('В архив')}>
                      <Archive size={17} aria-hidden />
                      <span>{tr('В архив')}</span>
                    </span>
                  )
                }
                version={item.version}
                confirm={
                  item.archived
                    ? ''
                    : dirty
                      ? tr(
                          'В этом слове есть несохранённые изменения. Отменить правки и убрать слово в архив?',
                        )
                      : tr('Убрать «') +
                        item.term +
                        tr('» из словаря и тренировок? В архиве останутся примеры и прогресс.')
                }
                run={async () => {
                  await api.PATCH('/api/v2/vocabulary/entries/{entry_id}', {
                    params: { path: { entry_id: item.id } },
                    body: { expected_version: item.version, archived: !item.archived },
                  });
                  if (item.archived) onRestored?.();
                }}
              />
            </div>
          )}
        </div>
        {item.translation ? (
          <p className="word-translation">{item.translation}</p>
        ) : (
          <small>
            {full ? tr('Добавьте перевод, чтобы повторять слово.') : tr('Слово пока без перевода.')}
          </small>
        )}
        {!!item.aliases.length && (
          <small>
            {tr('Также принимается · ')}
            <span lang="en">{item.aliases.join(' · ')}</span>
          </small>
        )}
        <div className="word-meta">
          {item.topic && (
            <span>
              <Tag size={14} aria-hidden />
              <span>{item.topic}</span>
            </span>
          )}
          {item.lesson_id != null && (
            <span>
              <BookOpen size={14} aria-hidden />
              {source && !source.current ? (
                <a href={'#lesson/' + item.lesson_id}>
                  {tr('К уроку · ')}
                  {source.title || tr('Урок №') + item.lesson_id}
                </a>
              ) : (
                <span>{source?.title || tr('Урок №') + item.lesson_id}</span>
              )}
            </span>
          )}
          {teacher && source?.hidden && (
            <span className="word-hidden">{tr('Скрыто до публикации')}</span>
          )}
          <span>
            {item.own ? tr('Моя запись') : teacher ? tr('Запись ученика') : tr('От преподавателя')}
          </span>
        </div>
        {mode !== 'meaning' && <WordGuide term={item.term} />}
      </div>
      <div className="word-practice">
        {item.definition && (
          <div>
            <small>{tr('Определение')}</small>
            <p lang="en">{item.definition}</p>
          </div>
        )}
        {!!item.examples.length && <Examples examples={item.examples} all={searching} />}
        {teacher && !item.examples.length && !item.definition && (
          <small>{tr('Пока без примеров')}</small>
        )}
        {!item.archived && item.examples_version > 0 && (
          <div>
            <button
              type="button"
              className="link"
              aria-expanded={history}
              onClick={() => setHistory(!history)}
            >
              {tr('История примеров')}
            </button>
            {history && <History id={item.id} />}
          </div>
        )}
        {!item.archived && (
          <div className="inline word-actions">
            {bookmark}
            <button
              type="button"
              className="link"
              disabled={!!mode}
              onClick={(event) => edit('examples', event.currentTarget)}
            >
              {item.examples.length ? (
                <>
                  <Pencil size={15} aria-hidden />
                  {tr('Изменить примеры')}
                </>
              ) : (
                <>
                  <Plus size={16} aria-hidden />
                  {tr('Добавить пример')}
                </>
              )}
            </button>
            <button
              type="button"
              className="link"
              disabled={!!mode}
              onClick={(event) => edit('definition', event.currentTarget)}
            >
              {item.definition ? (
                <>
                  <Pencil size={15} aria-hidden />
                  {tr('Изменить определение')}
                </>
              ) : (
                <>
                  <Plus size={16} aria-hidden />
                  {tr('Добавить определение')}
                </>
              )}
            </button>
          </div>
        )}
        {saved && <small role="status">{tr('Изменения сохранены.')}</small>}
      </div>
      {mode && (
        <EditWord
          item={item}
          mode={mode}
          dirty={dirty}
          setDirty={setDirty}
          close={(saved) => {
            setSaved(saved);
            setMode(undefined);
            setDirty(false);
          }}
        />
      )}
    </article>
  );
}
