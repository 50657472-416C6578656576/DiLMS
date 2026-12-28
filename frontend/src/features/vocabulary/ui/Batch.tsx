import { useLayoutEffect, useRef, useState } from 'react';
import { api, read, withKey, RequestError, type Body, type Read } from '../../../shared/api/client';
import { useAccount } from '../../../shared/api/queries';
import { dateLabel } from '../../../shared/lib/time';
import { useWarnOnLeave } from '../../../shared/lib/navigation';
import { Form, Remote, Field } from '../../../shared/ui';
import { Dialog } from '../../../shared/ui/Dialog';
import { question } from '../model/drill';
import { needsPractice } from './Progress';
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
        Составить задания
      </button>
      {open && (
        <Dialog title="Упражнения из слов" onClose={() => setOpen(false)}>
          <Remote query={lessons}>
            {(rows) => (
              <Composer
                student_id={student_id}
                room={room}
                items={items}
                lessons={rows.filter(
                  (lesson): lesson is Lesson =>
                    'published' in lesson && lesson.student_id === student_id,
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
  const [preview, setPreview] = useState<BatchInput>();
  const [result, setResult] = useState<{ created: number; lesson_id: number | null }>();
  const initialTarget = room ? 'warmup' : 'homework';
  const [target, setTarget] = useState<BatchInput['target']>(initialTarget);
  const [source, setSource] = useState<BatchInput['source']>('translation');
  const [lessonId, setLessonId] = useState(room?.lesson.id);
  const [selected, setSelected] = useState<number[]>([]);
  const [due, setDue] = useState('');
  // A single draft spans both forms, including choices made by bulk-selection buttons.
  const dirty =
    !result &&
    (!!preview ||
      selected.length > 0 ||
      !!due ||
      target !== initialTarget ||
      lessonId !== room?.lesson.id ||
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
  const lesson = eligible.find((item) => item.id === lessonId);
  const published = new Set(lessons.filter((item) => item.published).map((item) => item.id));
  const options = items.filter((word) => {
    if (word.lesson_id !== null && !published.has(word.lesson_id)) return false;
    const clue = question(word, source === 'translation' ? 'write' : source, true).clue;
    return !!clue && (source === 'context' || !clue.includes('___'));
  });
  const picked = options.filter((word) => selected.includes(word.id));
  const weak = options.filter(needsPractice);
  const stale =
    preview &&
    (!lesson ||
      preview.lesson_version !== lesson.version ||
      preview.material_id !== lesson.material_id ||
      (room?.lesson.id === lesson.id && room.lesson.material_version !== preview.expected_version) ||
      preview.words.some(
        ({ id, version }) => !picked.some((word) => word.id === id && word.version === version),
      ));
  const content = result ? (
    <p role="status">
      Добавлено упражнений · {result.created}{' '}
      {result.lesson_id && <a href={'#lesson/' + result.lesson_id}>К уроку</a>}
    </p>
  ) : preview ? (
    <Form
      track={false}
      label="Подтвердить выдачу"
      run={async (_, key) => {
        if (stale)
          throw new RequestError(409, 'vocabulary.preview_changed', 'Проверьте урок и слова заново.');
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
          }
          throw error;
        }
      }}
    >
      <strong>
        {preview.target === 'homework' ? 'На дом' : 'В разминку'} · {lesson?.title}
      </strong>
      {stale && <small role="alert">Урок или слова изменились. Обновите выбор перед выдачей.</small>}
      {preview.due && <small>Срок · {preview.due}</small>}
      {preview.confirmed.map((prompt, i) => (
        <p key={i}>
          {prompt.prompt}
          <br />
          {prompt.accepted.join(' · ')}
        </p>
      ))}
      <button type="button" className="quiet" onClick={() => setPreview(undefined)}>
        Изменить выбор
      </button>
    </Form>
  ) : (
    <Form
      track={false}
      key="selection"
      label="Предпросмотр упражнений"
      disabled={!lesson || !picked.length || picked.length !== selected.length}
      refresh={false}
      run={async () => {
        if (!lesson) return;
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
          throw new RequestError(409, 'vocabulary.context', 'Урок изменился. Заново выберите занятие.');
        const body: Body<'/api/v2/vocabulary/exercise-previews'> = {
          lesson_id: lesson.id,
          lesson_version: lesson.version,
          material_id: lesson.material_id,
          expected_version: current.lesson.material_version,
          student_id,
          source,
          target,
          words: picked.map(({ id, version }) => ({ id, version })),
          due: target === 'homework' && due ? due : null,
        };
        const result = await read(api.POST('/api/v2/vocabulary/exercise-previews', { body }));
        setPreview({ ...body, confirmed: result.preview });
      }}
    >
      <label>
        Куда добавить
        <select
          value={target}
          onChange={(event) => setTarget(event.target.value === 'homework' ? 'homework' : 'warmup')}
        >
          <option value="warmup">В разминку</option>
          <option value="homework">На дом</option>
        </select>
      </label>
      <label>
        Урок
        <select
          value={lesson?.id ?? ''}
          required
          onChange={(event) => setLessonId(event.target.value ? Number(event.target.value) : undefined)}
        >
          <option value="">Выберите урок</option>
          {eligible.map((item) => (
            <option key={item.id} value={item.id}>
              {dateLabel(item.start, timezone)} · {item.title || 'Без темы'}
            </option>
          ))}
        </select>
      </label>
      {!eligible.length && (
        <small>
          {target === 'homework' ? 'Сначала опубликуйте урок ученика.' : 'Сначала запланируйте занятие.'}
        </small>
      )}
      {target === 'homework' && (
        <Field
          name="due"
          label="Срок"
          type="date"
          value={due}
          onChange={(event) => setDue(event.target.value)}
        />
      )}
      <label>
        По чему вспомнить
        <select
          value={source}
          onChange={(event) => {
            const next = event.target.value;
            setSource(next === 'definition' || next === 'context' ? next : 'translation');
            setSelected([]);
          }}
        >
          <option value="translation">Перевод</option>
          <option value="definition">Определение</option>
          <option value="context">Пример</option>
        </select>
      </label>
      <small>Выбрано слов · {picked.length} из 20</small>
      {!!options.length && (
        <div className="inline">
          <button
            type="button"
            className="link"
            onClick={() => setSelected(options.slice(0, 20).map((item) => item.id))}
          >
            {options.length > 20 ? 'Первые 20' : 'Выбрать все'}
          </button>
          {!!weak.length && (
            <button
              type="button"
              className="link"
              onClick={() => setSelected(weak.slice(0, 20).map((item) => item.id))}
            >
              С ошибкой или подсказкой
            </button>
          )}
        </div>
      )}
      {!options.length && <small>Нет доступных ученику слов с такой подсказкой.</small>}
      {picked.length !== selected.length && (
        <button type="button" className="quiet" onClick={() => setSelected([])}>
          Сбросить изменившуюся подборку
        </button>
      )}
      {options.map((word) => (
        <label key={word.id}>
          <input
            type="checkbox"
            checked={selected.includes(word.id)}
            disabled={selected.length >= 20 && !selected.includes(word.id)}
            onChange={(event) =>
              setSelected(
                event.target.checked ? [...selected, word.id] : selected.filter((id) => id !== word.id),
              )
            }
          />
          {word.term} · {word.translation}
        </label>
      ))}
    </Form>
  );
  return (
    <div
      ref={stage}
      role="group"
      aria-label={result ? 'Результат выдачи' : preview ? 'Предпросмотр упражнений' : 'Выбор слов'}
      tabIndex={-1}
      data-dirty={dirty || undefined}
    >
      {content}
    </div>
  );
}
