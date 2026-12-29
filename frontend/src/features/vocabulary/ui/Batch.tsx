import { locale, tr } from '../../../shared/i18n';
import { useLayoutEffect, useRef, useState } from 'react';
import { api, read, withKey, RequestError, type Body, type Read } from '../../../shared/api/client';
import { useAccount, useRefresh } from '../../../shared/api/queries';
import { useWarnOnLeave } from '../../../shared/lib/navigation';
import { Form, Remote, Field } from '../../../shared/ui';
import { Dialog } from '../../../shared/ui/Dialog';
import { question } from '../model/drill';
import { needsPractice, ReviewDate } from './Progress';
import { useWordLessons } from './Filters';
import type { Entry, Live } from './Words';

type BatchInput = Body<'/api/v2/vocabulary/exercise-batches'>;
type Lesson = Extract<
  Read<'/api/v2/students/{student_id}/lessons'>['items'][number],
  { published: boolean }
>;
type Props = {
  items: Entry[];
  student_id: number;
  room: Extract<Live, { role: 'teacher' }> | undefined;
};
const hints = {
  translation: tr('Нужен заполненный перевод без пропусков.'),
  definition: tr('В определении не должно быть самого слова или его вариантов.'),
  context: tr(
    'Слово должно встречаться в примере ровно один раз. Здесь показан первый подходящий пример.',
  ),
};

export function Batch({ items, student_id, room }: Props) {
  const [open, setOpen] = useState(false);
  const lessons = useWordLessons(student_id, open);
  return (
    <>
      <button
        type="button"
        disabled={!items.length}
        className="quiet"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {tr('Составить задания')}
      </button>
      {open && (
        <Dialog title={tr('Упражнения из слов')} onClose={() => setOpen(false)}>
          <Remote query={lessons}>
            {(rows) => (
              <Composer
                key={student_id}
                student_id={student_id}
                room={room}
                items={items}
                lessons={rows.filter(
                  (lesson): lesson is Lesson =>
                    'published' in lesson && lesson.student_id === student_id && !lesson.deleted_at,
                )}
              />
            )}
          </Remote>
        </Dialog>
      )}
    </>
  );
}

function Composer({ items, student_id, room, lessons }: Props & { lessons: Lesson[] }) {
  const { timezone } = useAccount();
  const refresh = useRefresh();
  const [preview, setPreview] = useState<BatchInput>();
  const [result, setResult] = useState<{ created: number; lesson_id: number | null }>();
  const initialTarget = room ? 'warmup' : 'homework';
  const [target, setTarget] = useState<BatchInput['target']>(initialTarget);
  const [source, setSource] = useState<BatchInput['source']>('translation');
  const [chosen, setChosen] = useState<Pick<Lesson, 'id' | 'version' | 'material_id'> | undefined>(
    room?.lesson,
  );
  const [selected, setSelected] = useState<BatchInput['words']>([]);
  const [due, setDue] = useState('');
  // A single draft spans both forms, including choices made by bulk-selection buttons.
  const dirty =
    !result &&
    (!!preview ||
      selected.length > 0 ||
      !!due ||
      target !== initialTarget ||
      chosen?.id !== room?.lesson.id ||
      source !== 'translation');
  useWarnOnLeave(dirty);
  const stage = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = stage.current;
    const dialog = node?.closest('dialog');
    if (!node || !dialog) return;
    dialog.scrollTop = 0;
    if (preview || result) node.focus({ preventScroll: true });
    else if (dialog.open) node.querySelector('select')?.focus({ preventScroll: true });
  }, [preview, result]);
  const eligible = lessons.filter((lesson) =>
    target === 'warmup'
      ? lesson.status === 'planned'
      : lesson.published && (lesson.status === 'planned' || lesson.status === 'completed'),
  );
  const lesson = eligible.find(
    (item) =>
      item.id === chosen?.id &&
      item.version === chosen.version &&
      item.material_id === chosen.material_id,
  );
  const date = new Intl.DateTimeFormat(locale, {
    timeZone: timezone,
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const lessonLabel = (item: Lesson) =>
    date.format(new Date(item.start)) + ' · ' + (item.title || tr('Без темы'));
  const published = new Set(lessons.filter((item) => item.published).map((item) => item.id));
  const options = items.flatMap((word) => {
    if (
      word.student_id !== student_id ||
      word.archived ||
      (word.lesson_id !== null && !published.has(word.lesson_id))
    )
      return [];
    const clue = question(word, source === 'translation' ? 'write' : source, true).clue;
    return clue.trim() && (source === 'context' || !clue.includes('___')) ? [{ word, clue }] : [];
  });
  const versions = new Map(options.map(({ word }) => [word.id, word.version]));
  const picked = selected.filter(({ id, version }) => versions.get(id) === version);
  const changed = selected.length !== picked.length;
  const weak = options.filter(({ word }) => needsPractice(word));
  const pickFirst = (rows: typeof options) =>
    setSelected(rows.slice(0, 20).map(({ word: { id, version } }) => ({ id, version })));
  const stale =
    !!preview &&
    (!lesson ||
      changed ||
      (room?.lesson.id === lesson.id && room.lesson.material_version !== preview.expected_version) ||
      preview.student_id !== student_id);
  const content = result ? (
    <div role="status" className="stack">
      <strong>
        {tr('Добавлено упражнений · ')}
        {result.created}
      </strong>
      {result.lesson_id && (
        <>
          <p>
            {target === 'homework'
              ? tr('Ученик увидит задания в уроке и в разделе «Мои работы».')
              : tr('Разминка пока скрыта от ученика. Откройте блоки в уроке, когда будете готовы.')}
          </p>
          <a href={'#lesson/' + result.lesson_id}>{tr('К уроку')}</a>
        </>
      )}
    </div>
  ) : preview ? (
    <Form
      track={false}
      label={tr('Подтвердить выдачу')}
      replayAfterRefresh
      previewError={stale && tr('Проверьте урок и слова заново.')}
      actions={
        <button type="button" className="quiet" onClick={() => setPreview(undefined)}>
          {tr('Изменить выбор')}
        </button>
      }
      run={async (_, key) => {
        try {
          const result = await read(
            api.POST('/api/v2/vocabulary/exercise-batches', { body: preview, headers: withKey(key) }),
          );
          setResult(result);
        } catch (error) {
          if (error instanceof RequestError && error.code === 'vocabulary.preview_changed') {
            const { confirmed, ...request } = preview;
            void confirmed;
            const next = await read(api.POST('/api/v2/vocabulary/exercise-previews', { body: request }));
            setPreview({ ...request, confirmed: next.preview });
            throw new RequestError(
              409,
              error.code,
              tr('Предпросмотр обновлён. Проверьте вопросы и ответы ещё раз.'),
            );
          }
          throw error;
        }
      }}
    >
      <strong>
        {preview.target === 'homework' ? tr('На дом') : tr('В разминку')} ·{' '}
        {lesson && lessonLabel(lesson)}
      </strong>
      {stale && <small role="alert">{tr('Урок или слова изменились.')}</small>}
      <p>
        {preview.target === 'homework'
          ? tr('После подтверждения ученик увидит задания в уроке и в разделе «Мои работы».')
          : tr('Разминка останется скрытой, пока вы не откроете блоки в уроке.')}
        {preview.due && (
          <>
            {' '}
            {tr('Сдать до ')}
            <ReviewDate day={preview.due} />.
          </>
        )}
      </p>
      {preview.confirmed.length < preview.words.length && (
        <small>{tr('Одинаковые вопросы объединены. Подойдёт любой из указанных ответов.')}</small>
      )}
      <ol className="stack">
        {preview.confirmed.map(({ prompt, accepted }) => (
          <li key={prompt}>
            {prompt}
            <br />
            <small>
              {tr('Ответ · ')}
              <span lang="en">{accepted.join(' / ')}</span>
            </small>
          </li>
        ))}
      </ol>
      <small>
        {tr(
          'Каждый вопрос станет отдельным упражнением с автопроверкой. Правки словаря не изменят выданные задания.',
        )}
      </small>
    </Form>
  ) : (
    <Form
      track={false}
      key="selection"
      label={tr('Предпросмотр упражнений')}
      disabled={!lesson || !picked.length || changed}
      commandScope={JSON.stringify(selected)}
      refresh={false}
      run={async () => {
        if (!lesson) return;
        try {
          const current =
            room?.lesson.id === lesson.id
              ? room
              : await read(
                  api.GET('/api/v2/lessons/{lesson_id}/room', {
                    params: { path: { lesson_id: lesson.id } },
                  }),
                );
          if (
            current.role !== 'teacher' ||
            current.lesson.student_id !== student_id ||
            current.lesson.id !== lesson.id ||
            current.lesson.material_id !== lesson.material_id ||
            current.lesson.version !== lesson.version
          )
            throw new RequestError(
              409,
              'vocabulary.context',
              tr('Урок изменился. Заново выберите занятие.'),
            );
          const body: Body<'/api/v2/vocabulary/exercise-previews'> = {
            lesson_id: lesson.id,
            lesson_version: lesson.version,
            material_id: lesson.material_id,
            expected_version: current.lesson.material_version,
            student_id,
            source,
            target,
            words: picked,
            due: target === 'homework' && due ? due : null,
          };
          const result = await read(api.POST('/api/v2/vocabulary/exercise-previews', { body }));
          setPreview({ ...body, confirmed: result.preview });
        } catch (error) {
          if (error instanceof RequestError && (error.status === 409 || error.denied)) {
            await Promise.all([
              refresh('word-lessons', student_id),
              refresh('words', student_id, false),
            ]);
          }
          throw error;
        }
      }}
    >
      <label>
        {tr('Куда добавить')}
        <select
          value={target}
          onChange={(event) => {
            const next = event.target.value === 'homework' ? 'homework' : 'warmup';
            setTarget(next);
            if (lesson && (next === 'homework' ? !lesson.published : lesson.status !== 'planned'))
              setChosen(undefined);
          }}
        >
          <option value="warmup">{tr('В разминку')}</option>
          <option value="homework">{tr('На дом')}</option>
        </select>
      </label>
      <label>
        {tr('Урок')}
        <select
          value={lesson?.id ?? ''}
          required
          onChange={(event) =>
            setChosen(eligible.find((item) => item.id === Number(event.target.value)))
          }
        >
          <option value="">{tr('Выберите урок')}</option>
          {eligible.map((item) => (
            <option key={item.id} value={item.id}>
              {lessonLabel(item)}
            </option>
          ))}
        </select>
      </label>
      {chosen && !lesson && !!eligible.length && (
        <small role="alert">{tr('Урок изменился. Заново выберите занятие.')}</small>
      )}
      {!eligible.length && (
        <small>
          {target === 'homework'
            ? tr('Сначала опубликуйте урок ученика.')
            : tr('Сначала запланируйте занятие.')}
        </small>
      )}
      {target === 'homework' && (
        <Field
          name="due"
          label={tr('Срок (необязательно)')}
          aria-label={tr('Срок')}
          type="date"
          value={due}
          onChange={(event) => setDue(event.target.value)}
        />
      )}
      <label>
        {tr('По чему вспомнить')}
        <select
          value={source}
          onChange={(event) => {
            const next = event.target.value;
            setSource(next === 'definition' || next === 'context' ? next : 'translation');
            setSelected([]);
          }}
        >
          <option value="translation">{tr('Перевод')}</option>
          <option value="definition">{tr('Определение')}</option>
          <option value="context">{tr('Пример с пропуском')}</option>
        </select>
      </label>
      <small>
        {tr('Доступные ученику слова из текущей подборки. ')}
        {hints[source]}
      </small>
      <small role="status">
        {tr('Выбрано слов · ')}
        {picked.length}
        {tr(' из 20')}
      </small>
      {!!options.length && (
        <div className="inline">
          <button type="button" className="link" onClick={() => pickFirst(options)}>
            {options.length > 20 ? tr('Первые 20') : tr('Выбрать все')}
          </button>
          {!!weak.length && (
            <button type="button" className="link" onClick={() => pickFirst(weak)}>
              {tr('С ошибкой или подсказкой')}
            </button>
          )}
          {!!selected.length && (
            <button type="button" className="link" onClick={() => setSelected([])}>
              {tr('Снять выбор')}
            </button>
          )}
        </div>
      )}
      {!options.length && (
        <small>
          {tr('Подходящих слов нет. Выберите другую подсказку или измените фильтры словаря.')}
        </small>
      )}
      {changed && (
        <div role="alert">
          {tr('Некоторые слова изменились или стали недоступны. Выберите их заново.')}
          <button type="button" className="link" onClick={() => setSelected(picked)}>
            {tr('Убрать изменившиеся слова')}
          </button>
        </div>
      )}
      {!!options.length && (
        <div
          role="group"
          aria-label={tr('Доступные слова')}
          style={{ maxHeight: '40dvh', overflowY: 'auto', padding: 'var(--space-2)' }}
        >
          {options.map(({ word, clue }) => (
            <label key={word.id}>
              <input
                type="checkbox"
                checked={selected.some(({ id }) => id === word.id)}
                disabled={selected.length >= 20 && !selected.some(({ id }) => id === word.id)}
                onChange={(event) =>
                  setSelected(
                    event.target.checked
                      ? [...selected, { id: word.id, version: word.version }]
                      : selected.filter(({ id }) => id !== word.id),
                  )
                }
              />
              <span>
                <strong lang="en">{word.term}</strong> <br />
                <small lang={source === 'translation' ? 'ru' : 'en'}>{clue}</small>
              </span>
            </label>
          ))}
        </div>
      )}
    </Form>
  );
  return (
    <div
      ref={stage}
      role="group"
      aria-label={
        result ? tr('Результат выдачи') : preview ? tr('Предпросмотр упражнений') : tr('Выбор слов')
      }
      tabIndex={-1}
      data-dirty={dirty || undefined}
    >
      {content}
    </div>
  );
}
