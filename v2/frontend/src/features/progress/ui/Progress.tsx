import {
  api,
  read,
  collect,
  collectPage,
  withKey,
  RequestError,
  type Read,
} from '../../../shared/api/client';
import { useAccount, useRead } from '../../../shared/api/queries';
import { go } from '../../../shared/lib/navigation';
import { today } from '../../../shared/lib/time';
import { Field, Form, Note, Remote, Empty, Private, value } from '../../../shared/ui';

type Mistake = Read<'/api/v2/students/{student_id}/mistakes'>['items'][number];
type Teacher = Extract<Read<'/api/v2/lessons/{lesson_id}/room'>, { role: 'teacher' }>;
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
export function Warmups({ room }: { room: Teacher }) {
  const { lesson } = room;
  const rows = useRead(['mistakes', lesson.student_id], (signal) => mistakes(lesson.student_id, signal));
  return (
    <Remote query={rows}>
      {(items) =>
        items
          .filter((item) => !item.resolved)
          .map((item) => (
            <details key={item.id}>
              <summary>
                {item.skill || item.category} ·{' '}
                {item.manual_answer || item.correction || 'Попытка ' + item.attempt_id}
              </summary>
              {item.warmup && item.branch_version != null && (
                <Form
                  label="Использовать сохранённый пример"
                  version={item.branch_version}
                  run={(_, key) =>
                    api.POST('/api/v2/mistakes/{mistake_id}/warmups', {
                      params: { path: { mistake_id: item.id } },
                      headers: withKey(key),
                      body: {
                        expected_version: item.version,
                        lesson_id: lesson.id,
                        lesson_version: lesson.version,
                        material_id: lesson.material_id,
                        material_version: lesson.material_version,
                        from_adaptation: true,
                        branch_version: item.branch_version ?? 0,
                      },
                    })
                  }
                >
                  <p>{item.warmup.prompt}</p>
                  <small>Ключ · {item.warmup.answer_key.join(' · ')}</small>
                </Form>
              )}
              <Form
                version={item.version + '/' + lesson.material_version}
                label="Добавить в разминку"
                reset
                run={(data, key) =>
                  api.POST('/api/v2/mistakes/{mistake_id}/warmups', {
                    params: { path: { mistake_id: item.id } },
                    headers: withKey(key),
                    body: {
                      expected_version: item.version,
                      lesson_id: lesson.id,
                      lesson_version: lesson.version,
                      material_id: lesson.material_id,
                      material_version: lesson.material_version,
                      kind: 'gap',
                      prompt: value(data, 'prompt'),
                      answer_key: [value(data, 'key')],
                      options: [],
                    },
                  })
                }
              >
                <Field label="Новый вопрос с пропуском" name="prompt" required />
                <Field label="Правильный ответ" name="key" required />
              </Form>
            </details>
          ))
      }
    </Remote>
  );
}
function Journal({ id }: { id: number }) {
  const query = useRead(['mistakes', id], (signal) => mistakes(id, signal));
  return (
    <Private>
      <h2>Журнал ошибок</h2>
      <details>
        <summary>Записать устную ошибку</summary>
        <Form
          label="Добавить"
          reset
          run={(form, key) =>
            api.POST('/api/v2/mistakes', {
              headers: withKey(key),
              body: { ...changes(form), student_id: id, manual_answer: value(form, 'answer') },
            })
          }
        >
          <Note name="answer" label="Исходный ответ" required />
          <MistakeFields />
        </Form>
      </details>
      <Remote query={query}>
        {(items) =>
          items.map((item) => (
            <details key={item.id}>
              <summary>
                {item.resolved ? '✓ ' : ''}
                {item.manual_answer || 'Попытка ' + item.attempt_id} · {item.skill || item.category}
              </summary>
              <Form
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
export function Bookmark({
  student_id,
  source,
}: {
  student_id: number;
  source: { entry_id: number } | { block_revision_id: number; fragment: string };
}) {
  return (
    <Form
      secondary
      label="В закладки"
      run={(_, key) =>
        api.POST('/api/v2/bookmarks', {
          headers: withKey(key),
          body: { student_id, fragment: '', ...source },
        })
      }
    />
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
        {({ items, teacher_id }) =>
          items.length ? (
            items.map((item) => {
              const path = { bookmark_id: item.id };
              const visible = 'shared' in item;
              return (
                <div key={item.id} className="stack">
                  <p>{visible ? item.fragment : 'Источник недоступен'}</p>
                  {!teacher && (
                    <div className="inline">
                      {visible && (
                        <Form
                          secondary
                          label={item.shared ? 'Отозвать доступ' : 'Обсудить с преподавателем'}
                          run={() =>
                            api.PATCH('/api/v2/bookmarks/{bookmark_id}', {
                              params: { path },
                              body: {
                                expected_version: item.version,
                                shared: !item.shared,
                                ...(item.shared
                                  ? {}
                                  : { recipient_id: teacher_id, source_version: item.source_version }),
                              },
                            })
                          }
                        />
                      )}
                      <Form
                        secondary
                        label="Удалить закладку"
                        run={() =>
                          api.DELETE('/api/v2/bookmarks/{bookmark_id}', {
                            params: { path, query: { expected_version: item.version } },
                          })
                        }
                      />
                    </div>
                  )}
                </div>
              );
            })
          ) : (
            <Empty>Нет закладок</Empty>
          )
        }
      </Remote>
    </section>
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
          <Field
            name="month"
            type="month"
            label="Месяц"
            value={month}
            onChange={(event) => {
              if (event.target.value) go('progress/' + student_id + '/' + event.target.value);
            }}
          />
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
                  Верных ответов — {data.correct} из {data.attempts}. Самостоятельно —{' '}
                  {data.independent_correct}. С помощью — {data.assisted}.
                </p>
                <p>
                  Словарь · {data.vocabulary_correct} из {data.vocabulary_attempts}
                </p>
                {data.average_score !== null && <p>Средний балл · {data.average_score.toFixed(1)}</p>}
                {data.comparisons.map((pair) => (
                  <div key={pair.before_id} className="row">
                    <b>{pair.skill}</b>
                    <span>
                      {outcome(pair.before_correct)} → {outcome(pair.after_correct)}
                    </span>
                  </div>
                ))}
              </>
            )}
          </Remote>
        </section>
        <section className="paper stack">
          <h2>Отчёт за месяц</h2>
          <Remote query={report}>
            {(result) => {
              const item = 'missing' in result ? null : result;
              if (user.role === 'student')
                return <p className="answer">{item?.text || 'Отчёт пока не опубликован.'}</p>;
              return (
                <>
                  <Form
                    key={month}
                    label="Сохранить черновик"
                    version={item?.version ?? null}
                    compare={<p>{item?.text}</p>}
                    run={(data) =>
                      api.PUT('/api/v2/students/{student_id}/reports/{month}', {
                        params: { path },
                        body: { expected_version: item?.version ?? null, text: value(data, 'text') },
                      })
                    }
                  >
                    <Note name="text" label="Комментарий к результатам" defaultValue={item?.text} />
                  </Form>
                  {item && (
                    <div className="inline">
                      {[true, false]
                        .filter((on) => on || item.published)
                        .map((on) => (
                          <Form
                            key={String(on)}
                            secondary
                            label={on ? 'Опубликовать' : 'Скрыть отчёт'}
                            run={(_, key) =>
                              api.POST('/api/v2/reports/{report_id}/publications', {
                                params: { path: { report_id: item.id } },
                                headers: withKey(key),
                                body: { expected_version: item.version, published: on },
                              })
                            }
                          />
                        ))}
                    </div>
                  )}
                </>
              );
            }}
          </Remote>
        </section>
      </div>
      <div className="stack">
        <Bookmarks student_id={student_id} />
        {user.role === 'teacher' && <Journal id={student_id} />}
      </div>
    </div>
  );
}
