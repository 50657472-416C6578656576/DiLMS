import { MonthPicker } from '../../../shared/ui/MonthPicker';
import { Bookmark, Bookmarks } from './Bookmarks';
import { ReportEditor } from './ReportEditor';
import { WarmupItem, type Mistake, type Teacher } from './Warmup';
import { api, read, collect, withKey, RequestError } from '../../../shared/api/client';
import { useAccount, useRead } from '../../../shared/api/queries';
import { today } from '../../../shared/lib/time';
import { Field, Form, Note, Remote, Private, value } from '../../../shared/ui';

export { Bookmark, Bookmarks };

function mistakes(student_id: number, signal: AbortSignal) {
  return collect((cursor) =>
    read(
      api.GET('/api/v2/students/{student_id}/mistakes', {
        signal,
        params: { path: { student_id }, query: cursor ? { cursor } : {} },
      }),
    ),
  );
}
function MistakeFields({ item }: { item?: Mistake }) {
  return (
    <>
      <Field name="skill" label="Навык" defaultValue={item?.skill} />
      <Field name="category" label="Категория" defaultValue={item?.category ?? 'other'} required />
      <Note name="correction" label="Исправление" defaultValue={item?.correction} />
      <Note name="note" label="Личная заметка" defaultValue={item?.note} />
      <Field name="due" label="Когда повторить" type="date" defaultValue={item?.due ?? ''} />
      <label>
        <input type="checkbox" name="resolved" defaultChecked={item?.resolved} /> Закрепили
      </label>
    </>
  );
}
function changes(form: FormData) {
  return {
    skill: value(form, 'skill'),
    category: value(form, 'category'),
    correction: value(form, 'correction'),
    note: value(form, 'note'),
    due: value(form, 'due') || null,
    resolved: form.has('resolved'),
  };
}
function OralMistake({ id, material }: { id: number; material?: number }) {
  return (
    <details>
      <summary>Записать устную ошибку</summary>
      <Form
        label="Добавить"
        reset
        success="Ошибка добавлена в журнал"
        run={(form, key) =>
          api.POST('/api/v2/mistakes', {
            headers: withKey(key),
            body: {
              ...changes(form),
              student_id: id,
              material_id: material ?? null,
              manual_answer: value(form, 'answer'),
            },
          })
        }
      >
        <Note name="answer" label="Исходный ответ" required />
        <MistakeFields />
      </Form>
    </details>
  );
}
export function Warmups({ room }: { room: Teacher }) {
  const { lesson } = room;
  const teacher = useAccount().role === 'teacher' && room.role === 'teacher';
  const rows = useRead(
    ['mistakes', lesson.student_id],
    (signal) => mistakes(lesson.student_id, signal),
    undefined,
    teacher,
  );
  if (!teacher) return null;
  return (
    <section
      className="stack"
      aria-label="Разминка по ошибкам"
      key={[lesson.student_id, lesson.id, lesson.material_id].join('/')}
    >
      <OralMistake id={lesson.student_id} material={lesson.material_id} />
      {lesson.status !== 'planned' && <p>Добавить разминку можно в запланированный урок.</p>}
      <Remote query={rows}>
        {(items) => {
          const pending = items.filter(
            (item) => item.student_id === lesson.student_id && !item.resolved,
          );
          return pending.length ? (
            pending.map((item) => <WarmupItem key={item.id} room={room} item={item} />)
          ) : (
            <p>В журнале нет ошибок для повторения.</p>
          );
        }}
      </Remote>
    </section>
  );
}
function Journal({ id }: { id: number }) {
  const query = useRead(['mistakes', id], (signal) => mistakes(id, signal));
  return (
    <Private>
      <h2>Журнал ошибок</h2>
      <OralMistake id={id} />
      <Remote query={query}>
        {(items) =>
          items.map((item) => (
            <details key={item.id}>
              <summary>
                {item.resolved ? '✓ ' : ''}
                {item.manual_answer || 'Попытка ' + item.attempt_id} · {item.skill || item.category}
              </summary>
              <Form
                showOnEdit
                version={item.version}
                run={(data) =>
                  api.PATCH('/api/v2/mistakes/{mistake_id}', {
                    params: { path: { mistake_id: item.id } },
                    body: { ...changes(data), expected_version: item.version },
                  })
                }
              >
                <MistakeFields item={item} />
              </Form>
            </details>
          ))
        }
      </Remote>
    </Private>
  );
}
function outcome(value: boolean | null) {
  return value === null ? 'ручная проверка' : value ? 'верно' : 'с ошибкой';
}
export function Progress({
  student_id,
  initialMonth = '',
}: {
  student_id: number;
  initialMonth?: string;
}) {
  const user = useAccount();
  const month = initialMonth || today(user.timezone).slice(0, 7);
  const path = { student_id, month };
  const progress = useRead(['progress', student_id, month], (signal) =>
    read(
      api.GET('/api/v2/students/{student_id}/progress', {
        signal,
        params: { path: { student_id }, query: { month } },
      }),
    ),
  );
  const report = useRead(['report', student_id, month], async (signal) => {
    try {
      return await read(
        api.GET('/api/v2/students/{student_id}/reports/{month}', { params: { path }, signal }),
      );
    } catch (error) {
      if (error instanceof RequestError && error.status === 404) return { missing: true } as const;
      throw error;
    }
  });
  return (
    <div className="columns">
      <div className="stack">
        <section className="paper stack">
          <MonthPicker month={month} route={(period) => 'progress/' + student_id + '/' + period} />
          {user.role === 'student' && (
            <section className="stack">
              <h2>Отчёт за месяц</h2>
              <Remote query={report}>
                {(result) => (
                  <p className="answer">
                    {'missing' in result ? 'Отчёт пока не опубликован.' : result.text}
                  </p>
                )}
              </Remote>
            </section>
          )}
          <Remote query={progress}>
            {(data) => (
              <>
                <h2>
                  {data.completed} занятий · {data.minutes} мин
                </h2>
                <p>
                  Пропущено — {data.missed}. Завершено домашних работ — {data.finished} из{' '}
                  {data.homework}.
                </p>
                <p>
                  Верных ответов — {data.correct} из {data.attempts}. Верно без подсказки —{' '}
                  {data.independent_correct}. Всего попыток с подсказкой — {data.assisted}.
                </p>
                <p>
                  Словарь · {data.vocabulary_correct} из {data.vocabulary_attempts}
                </p>
                {data.average_score !== null && <p>Средний балл · {data.average_score.toFixed(1)}</p>}
                {!!data.comparisons.length && <h3>Первые попытки в разных заданиях</h3>}
                {data.comparisons.map((pair) => (
                  <div key={pair.before_id} className="row">
                    <b>{pair.skill}</b>
                    <span>
                      Раньше — {outcome(pair.before_correct)}. Позже — {outcome(pair.after_correct)}.
                    </span>
                  </div>
                ))}
              </>
            )}
          </Remote>
        </section>
        {user.role === 'teacher' && (
          <section className="paper stack">
            <h2>Отчёт за месяц</h2>
            <Remote query={report}>
              {(result) => (
                <ReportEditor
                  key={student_id + '-' + month}
                  path={path}
                  report={'missing' in result ? null : result}
                />
              )}
            </Remote>
          </section>
        )}
      </div>
      <div className="stack">
        <Bookmarks student_id={student_id} />
        {user.role === 'teacher' && <Journal id={student_id} />}
      </div>
    </div>
  );
}
