import { useState } from 'react';
import { ChevronLeft, ChevronRight, CalendarDays } from 'lucide-react';
import { api, collect, read, withKey, type Body } from '../../../shared/api/client';
import { useAccount, useRead } from '../../../shared/api/queries';
import { go } from '../../../shared/lib/navigation';
import { local, asZoned, monthAt, dateLabel } from '../../../shared/lib/time';
import { Field, Form, Empty, Remote, statusName, value, number } from '../../../shared/ui';
import { useLessons, type Lesson, type TeacherLesson, type People } from '../api';
import { Create } from './Create';

function History({ id, zone }: { id: number; zone: string }) {
  const query = useRead(['lesson-history', id], (signal) =>
    collect((cursor) =>
      read(
        api.GET('/api/v2/lessons/{lesson_id}/history', {
          signal,
          params: { path: { lesson_id: id }, query: cursor ? { cursor } : {} },
        }),
      ),
    ),
  );
  return (
    <Remote query={query}>
      {(rows) => (
        <ol>
          {rows.map((row) => (
            <li key={row.version}>
              {row.start ? dateLabel(row.start, zone) : 'Дата неизвестна'} · {row.duration} мин ·{' '}
              {row.status && statusName(row.status)}
            </li>
          ))}
        </ol>
      )}
    </Remote>
  );
}
const statuses = ['planned', 'completed', 'missed', 'cancelled'] as const;
function Edit({ lesson, others, zone }: { lesson: TeacherLesson; others: Lesson[]; zone: string }) {
  const [history, setHistory] = useState(false);
  const path = { lesson_id: lesson.id };
  const version = lesson.version;
  const swap = others.filter(
    (other) => other.student_id === lesson.student_id && other.id !== lesson.id,
  );
  return (
    <div className="stack edit">
      <Form
        version={version}
        label="Изменить встречу"
        run={(data) =>
          api.PATCH('/api/v2/lessons/{lesson_id}', {
            params: { path },
            body: {
              expected_version: version,
              duration: number(data, 'duration'),
              start: asZoned(value(data, 'start'), zone),
              call_url: value(data, 'call_url'),
              status: statuses.find((status) => status === data.get('status')) ?? 'planned',
            },
          })
        }
      >
        <Field name="start" type="datetime-local" required defaultValue={local(lesson.start, zone)} />
        <Field name="duration" type="number" min={1} max={120} required defaultValue={lesson.duration} />
        <Field name="call_url" type="url" pattern="https://.*" defaultValue={lesson.call_url} />
        <label>
          Статус
          <select name="status" defaultValue={lesson.status}>
            {statuses.map((status) => (
              <option key={status} value={status}>
                {statusName(status)}
              </option>
            ))}
          </select>
        </label>
      </Form>
      {!!swap.length && (
        <Form
          secondary
          label="Обменять темы"
          version={version}
          run={(data, key) => {
            const other = swap.find((candidate) => candidate.id === number(data, 'other'));
            if (!other) throw Error();
            return api.POST('/api/v2/lesson-swaps', {
              headers: withKey(key),
              body: {
                first_id: lesson.id,
                first_version: version,
                second_id: other.id,
                second_version: other.version,
              },
            });
          }}
        >
          <label>
            Вторая встреча
            <select name="other" required>
              {swap.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {dateLabel(candidate.start, zone)} · {candidate.title}
                </option>
              ))}
            </select>
          </label>
        </Form>
      )}
      <div className="inline between">
        <button className="link" onClick={() => setHistory(!history)}>
          История
        </button>
        <Form
          label="В корзину"
          confirm="Переместить занятие в корзину?"
          secondary
          run={() =>
            api.DELETE('/api/v2/lessons/{lesson_id}', {
              params: { path, query: { expected_version: version } },
            })
          }
        />
      </div>
      {history && <History id={lesson.id} zone={zone} />}
    </div>
  );
}
function SeriesMove({ series, items, zone }: { series: number; items: TeacherLesson[]; zone: string }) {
  return (
    <details>
      <summary>Перенести серию · {items.length} в этом месяце</summary>
      <Form
        label="Подтвердить перенос"
        version={items.map((item) => item.version).join(',')}
        run={(form, key) => {
          const dates = items
            .filter((item) => form.has('move' + item.id))
            .map((item) => ({
              lesson_id: item.id,
              expected_version: item.version,
              start: asZoned(value(form, 'date' + item.id), zone),
            }));
          return api.POST('/api/v2/lesson-series/{series_id}/moves', {
            params: { path: { series_id: series } },
            headers: withKey(key),
            body: {
              dates,
              timezone: zone,
              expected_version: items[0]?.series_version ?? 0,
              include_individual: form.has('individual'),
            },
          });
        }}
      >
        {items.map((item) => (
          <div key={item.id} className="stack">
            <label>
              <input type="checkbox" name={'move' + item.id} />
              {item.title} {item.individual_time ? '· отдельный перенос' : ''}
            </label>
            <Field
              name={'date' + item.id}
              label="Новое время"
              type="datetime-local"
              defaultValue={local(item.start, zone)}
            />
          </div>
        ))}
        <label>
          <input type="checkbox" name="individual" /> Включить индивидуальные переносы
        </label>
      </Form>
    </details>
  );
}
function CopyProgram({
  lessons,
  people,
  zone,
  source,
}: {
  lessons: Lesson[];
  people: People;
  zone: string;
  source: number;
}) {
  const [preview, setPreview] = useState<Body<'/api/v2/program-copies'>>();
  return (
    <details className="paper">
      <summary>Копировать темы другому ученику</summary>
      <Form
        label="Проверить копию"
        refresh={false}
        onEdit={() => setPreview(undefined)}
        run={async (data) => {
          const dates = lessons
            .filter((item) => data.has('select' + item.id))
            .map((item) => ({
              lesson_id: item.id,
              start: asZoned(value(data, 'at' + item.id), zone),
              duration: item.duration,
              block_ids: [],
              include_outline: data.has('outline'),
            }));
          const body = {
            source_student_id: source,
            student_id: number(data, 'target'),
            timezone: zone,
            dates,
          };
          const { confirmed } = await read(api.POST('/api/v2/program-copy/previews', { body }));
          setPreview({ ...body, confirmed });
        }}
      >
        <label>
          Кому
          <select name="target" required>
            {people
              .filter((person) => person.id !== source)
              .map((person) => (
                <option value={person.id} key={person.id}>
                  {person.name}
                </option>
              ))}
          </select>
        </label>
        <p>
          Копируются названия тем. Для переноса отдельных упражнений используйте библиотеку в редакторе
          урока.
        </p>
        {lessons.map((item) => (
          <div key={item.id} className="stack">
            <label>
              <input type="checkbox" name={'select' + item.id} />
              {item.title || 'Без темы'}
            </label>
            <Field
              name={'at' + item.id}
              type="datetime-local"
              label="Время новой встречи"
              defaultValue={local(item.start, zone)}
            />
          </div>
        ))}
        <label>
          <input name="outline" type="checkbox" /> Скопировать планы уроков
        </label>
      </Form>
      {preview && (
        <Form
          label="Скопировать"
          run={async (_, key) => {
            await api.POST('/api/v2/program-copies', { headers: withKey(key), body: preview });
            setPreview(undefined);
            go('calendar/' + preview.student_id + '/0/' + preview.dates[0]?.start.slice(0, 7));
          }}
        >
          <p>{people.find((person) => person.id === preview.student_id)?.name}</p>
          {preview.dates.map((date) => (
            <p key={date.lesson_id}>
              {dateLabel(date.start, zone)} · {lessons.find((item) => item.id === date.lesson_id)?.title}
            </p>
          ))}
        </Form>
      )}
    </details>
  );
}
function Trash({ zone }: { zone: string }) {
  const query = useRead(['trash'], (signal) =>
    collect((cursor) =>
      read(api.GET('/api/v2/lessons/trash', { signal, params: { query: cursor ? { cursor } : {} } })),
    ),
  );
  return (
    <Remote query={query}>
      {(items) =>
        items.length ? (
          items.map((item) => (
            <div className="row" key={item.id}>
              <div>
                <h3>{item.title}</h3>
                {dateLabel(item.start, zone)}
              </div>
              <Form
                secondary
                label="Восстановить"
                run={(_, key) =>
                  api.POST('/api/v2/lessons/{lesson_id}/restore', {
                    params: { path: { lesson_id: item.id } },
                    headers: withKey(key),
                    body: { expected_version: item.version },
                  })
                }
              />
            </div>
          ))
        ) : (
          <Empty>Корзина пуста</Empty>
        )
      }
    </Remote>
  );
}
export function Schedule({
  studentId,
  month,
  people,
}: {
  studentId: number;
  month: string;
  people: People;
}) {
  const { timezone: zone, role } = useAccount();
  const lessons = useLessons(studentId, zone, month);
  const [editing, setEditing] = useState<number>();
  const [trash, setTrash] = useState(false);
  const teacher = role === 'teacher';
  const route = (m: string, id = studentId) => 'calendar/' + id + '/0/' + m;
  return (
    <main className="stack">
      <div className="inline between">
        <div>
          <h1>{teacher ? 'Календарь' : 'Уроки'}</h1>
          <p>{zone}</p>
        </div>
        {teacher && (
          <button className="quiet" onClick={() => setTrash(!trash)}>
            {trash ? 'К расписанию' : 'Корзина'}
          </button>
        )}
      </div>
      {trash ? (
        <section className="paper stack">
          <h2>Корзина</h2>
          <Trash zone={zone} />
        </section>
      ) : (
        <div className={teacher ? 'workspace' : 'stack'}>
          <section className="paper stack">
            <div className="inline between">
              <div className="inline month">
                <a href={'#' + route(monthAt(month, -1))} aria-label="Предыдущий месяц">
                  <ChevronLeft />
                </a>
                <input
                  aria-label="Месяц"
                  type="month"
                  value={month}
                  onChange={(event) => {
                    if (event.target.value) go(route(event.target.value));
                  }}
                />
                <a href={'#' + route(monthAt(month, 1))} aria-label="Следующий месяц">
                  <ChevronRight />
                </a>
              </div>
              {teacher && (
                <select
                  aria-label="По ученику"
                  value={studentId}
                  onChange={(event) => go(route(month, Number(event.target.value)))}
                >
                  <option value="0">Все ученики</option>
                  {people.map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <Remote query={lessons}>
              {(items) => {
                const series = new Map<number, TeacherLesson[]>();
                for (const item of items)
                  if ('series_id' in item && item.series_id)
                    series.set(item.series_id, [...(series.get(item.series_id) ?? []), item]);
                return (
                  <>
                    {!items.length && (
                      <Empty>
                        <CalendarDays /> В этом месяце пока нет уроков.
                      </Empty>
                    )}
                    {items.map((item) => (
                      <article key={item.id} className="entry">
                        <div className="row">
                          <div>
                            <small>
                              {dateLabel(item.start, zone)} · {item.duration} мин
                            </small>
                            <h3>
                              <a href={'#lesson/' + item.id}>{item.title || 'Без темы'}</a>
                            </h3>
                            <small>
                              {people.find((person) => person.id === item.student_id)?.name} ·{' '}
                              {statusName(item.status)}{' '}
                              {'published' in item && !item.published && ' · Скрыто'}
                            </small>
                          </div>
                          {teacher ? (
                            <button
                              className="quiet"
                              onClick={() => setEditing(editing === item.id ? undefined : item.id)}
                            >
                              {editing === item.id ? 'Закрыть' : 'Изменить'}
                            </button>
                          ) : (
                            <a className="button" href={'#lesson/' + item.id}>
                              Открыть урок
                            </a>
                          )}
                        </div>
                        {editing === item.id && 'published' in item && (
                          <Edit lesson={item} zone={zone} others={items} />
                        )}
                      </article>
                    ))}
                    {Array.from(series, ([id, rows]) => (
                      <SeriesMove key={id} series={id} items={rows} zone={zone} />
                    ))}
                    {teacher && !!studentId && people.length > 1 && !!items.length && (
                      <CopyProgram lessons={items} people={people} zone={zone} source={studentId} />
                    )}
                  </>
                );
              }}
            </Remote>
          </section>
          {teacher && (
            <Create people={people} studentId={studentId} month={month} key={studentId + '-' + month} />
          )}
        </div>
      )}
    </main>
  );
}
