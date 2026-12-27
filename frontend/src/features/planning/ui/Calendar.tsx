import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Temporal } from '@js-temporal/polyfill';
import { ChevronRight, CalendarDays, Plus, Trash2 } from 'lucide-react';
import { api, collect, read, RequestError, withKey, type Body } from '../../../shared/api/client';
import { useAccount, useRead } from '../../../shared/api/queries';
import { canLeave, go } from '../../../shared/lib/navigation';
import { local, asZoned, dateLabel, today } from '../../../shared/lib/time';
import { Field, Form, Empty, Remote, statusName, value, number } from '../../../shared/ui';
import { useLessons, type Lesson, type TeacherLesson, type People } from '../api';
import { Create } from './Create';
import { MonthPicker } from '../../../shared/ui/MonthPicker';
import './calendar.css';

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
export function MoveToTrash({ lesson, compact = false }: { lesson: TeacherLesson; compact?: boolean }) {
  const title = lesson.title || 'Без темы';
  return (
    <Form
      label={compact ? <Trash2 size={16} aria-label={'В корзину · ' + title} /> : 'В корзину'}
      confirm={'Переместить занятие «' + title + '» в корзину?'}
      secondary
      run={() =>
        api.DELETE('/api/v2/lessons/{lesson_id}', {
          params: { path: { lesson_id: lesson.id }, query: { expected_version: lesson.version } },
        })
      }
    />
  );
}
export function EditLesson({
  lesson,
  others,
  zone,
}: {
  lesson: TeacherLesson;
  others: Lesson[];
  zone: string;
}) {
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
        <MoveToTrash lesson={lesson} />
      </div>
      {history && <History id={lesson.id} zone={zone} />}
    </div>
  );
}
function MoveDates({ items, zone }: { items: TeacherLesson[]; zone: string }) {
  const [individual, setIndividual] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  return (
    <>
      <p>Перенесутся только отмеченные занятия этого месяца. Часовой пояс · {zone}.</p>
      {items.some((item) => item.individual_time) && (
        <label>
          <input
            type="checkbox"
            name="individual"
            checked={individual}
            onChange={(event) => setIndividual(event.target.checked)}
          />
          Включить индивидуальные переносы
        </label>
      )}
      {items.map((item) => {
        const available = !item.individual_time || individual;
        const checked = available && selected.includes(item.id);
        const name = (item.title.trim() || 'Без темы') + ' · ' + dateLabel(item.start, zone);
        return (
          <div key={item.id} className="series-date">
            <label>
              <input
                type="checkbox"
                name={'move' + item.id}
                disabled={!available}
                checked={checked}
                onChange={(event) =>
                  setSelected(
                    event.target.checked
                      ? [...selected, item.id]
                      : selected.filter((id) => id !== item.id),
                  )
                }
              />
              {name}
              {item.individual_time ? ' · отдельный перенос' : ''}
            </label>
            <Field
              name={'date' + item.id}
              label="Новое время"
              aria-label={'Новое время · ' + name}
              type="datetime-local"
              disabled={!checked}
              required
              defaultValue={local(item.start, zone)}
            />
          </div>
        );
      })}
    </>
  );
}
function SeriesMove({
  series,
  items,
  zone,
  people,
}: {
  series: number;
  items: TeacherLesson[];
  zone: string;
  people: People;
}) {
  const first = items[0];
  const last = items.at(-1);
  if (!first || !last) return null;
  const student =
    people.find((person) => person.id === first.student_id)?.name || 'Ученик №' + first.student_id;
  return (
    <details className="series-move">
      <summary>
        Перенести серию №{series} · {student}
        <small>
          {dateLabel(first.start, zone)}
          {first !== last && ' — ' + dateLabel(last.start, zone)}
          {' · '}занятий в этом месяце {items.length}
        </small>
      </summary>
      <Form
        label="Подтвердить перенос"
        version={[first.series_version, ...items.map((item) => item.id + '/' + item.version)].join(',')}
        run={(form, key) => {
          const dates = items
            .filter(
              (item) => form.has('move' + item.id) && (!item.individual_time || form.has('individual')),
            )
            .map((item) => ({
              lesson_id: item.id,
              expected_version: item.version,
              start: asZoned(value(form, 'date' + item.id), zone),
            }));
          if (!dates.length)
            throw new RequestError(422, 'calendar.no_dates', 'Отметьте занятия для переноса.');
          return api.POST('/api/v2/lesson-series/{series_id}/moves', {
            params: { path: { series_id: series } },
            headers: withKey(key),
            body: {
              dates,
              timezone: zone,
              expected_version: first.series_version ?? 0,
              include_individual: form.has('individual'),
            },
          });
        }}
      >
        <MoveDates items={items} zone={zone} />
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
const dayFormat = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'UTC',
  day: 'numeric',
  month: 'long',
});
const weekdayFormat = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'UTC',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});

function savedDay(userId: number, month: string, initialDay: string) {
  if (history.state?.calendarDay === undefined) return initialDay;
  const saved = history.state?.calendarDay;
  const date: unknown = saved?.date;
  if (saved?.userId !== userId || typeof date !== 'string' || !date.startsWith(month + '-')) return '';
  const parsed = new Date(date);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === date ? date : '';
}

function MonthGrid({
  month,
  current,
  selected,
  counts,
  pick,
}: {
  month: string;
  current: string;
  selected: string;
  counts: Map<string, number> | null;
  pick: (day: string) => void;
}) {
  const first = Temporal.PlainDate.from(month + '-01');
  return (
    <div className="calendar-month" role="group" aria-label="Выбор дня">
      {['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((day) => (
        <span key={day}>{day}</span>
      ))}
      {Array.from({ length: first.daysInMonth }, (_, i) => {
        const date = first.with({ day: i + 1 }).toString();
        const count = counts?.get(date) ?? 0;
        const label = dayFormat.format(new Date(date));
        return (
          <button
            key={date}
            style={i === 0 ? { gridColumnStart: first.dayOfWeek } : undefined}
            aria-label={counts ? label + ', занятий ' + count : label}
            aria-pressed={selected === date}
            aria-current={date === current ? 'date' : undefined}
            onClick={() => pick(selected === date ? '' : date)}
          >
            {i + 1}
            <span className="calendar-dots" aria-hidden="true">
              {count > 3 ? count : Array.from({ length: count }, (_, n) => <i key={n} />)}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function Schedule({
  initialDay = '',
  studentId,
  month,
  people,
  action,
  children,
}: {
  studentId: number;
  month: string;
  people: People;
  action: string;
  initialDay?: string;
  children?: ReactNode;
}) {
  const { timezone: zone, role, id: userId } = useAccount();
  const lessons = useLessons(studentId, zone, month);
  const [editing, setEditing] = useState<number>();
  const [trash, setTrash] = useState(false);
  const [day, setDay] = useState(() => (role === 'student' ? savedDay(userId, month, initialDay) : ''));
  const agenda = useRef<HTMLElement>(null);
  useEffect(() => {
    if (
      role === 'student' &&
      day &&
      lessons.isSuccess &&
      window.matchMedia?.('(max-width: 860px)').matches
    )
      agenda.current?.querySelector('.entry, .empty')?.scrollIntoView?.({ block: 'nearest' });
  }, [day, role, lessons.isSuccess]);
  const [mode, setMode] = useState({ series: action === 'series', focus: !!action });
  const teacher = role === 'teacher';
  const route = (m: string, id = studentId) => 'calendar/' + id + '/0/' + m;
  const current = today(zone);
  const counts = new Map<string, number>();
  if (lessons.isSuccess) {
    for (const item of lessons.data) {
      if (item.status === 'cancelled') continue;
      const date = local(item.start, zone).slice(0, 10);
      counts.set(date, (counts.get(date) ?? 0) + 1);
    }
  }
  function changeMode(series: boolean) {
    if (series === mode.series || canLeave()) setMode({ series, focus: true });
  }
  function pick(date: string) {
    if (editing && !canLeave()) return;
    if (role === 'student')
      history.replaceState({ ...history.state, calendarDay: date ? { userId, date } : null }, '');
    setEditing(undefined);
    setDay(date);
  }
  return (
    <main className="stack">
      <div className="inline between">
        <div>
          <div className="eyebrow">{zone}</div>
          <h1>{teacher ? 'Календарь' : 'Уроки'}</h1>
        </div>
        {teacher && (
          <div className="inline calendar-actions">
            <button
              className="link"
              onClick={() => {
                if (canLeave()) {
                  setTrash(!trash);
                  setEditing(undefined);
                }
              }}
            >
              {trash ? 'К расписанию' : 'Корзина'}
            </button>
            {!trash && !!people.length && (
              <>
                <button className="quiet" onClick={() => changeMode(true)}>
                  <CalendarDays size={17} /> План на месяц
                </button>
                <button onClick={() => changeMode(false)}>
                  <Plus size={17} /> Новое занятие
                </button>
              </>
            )}
          </div>
        )}
      </div>
      {trash ? (
        <section className="paper stack">
          <h2>Корзина</h2>
          <Trash zone={zone} />
        </section>
      ) : (
        <div className={'calendar-layout' + (mode.focus ? ' calendar-intent' : '')}>
          <section aria-label="Календарь на месяц" className="paper stack calendar-picker">
            <MonthPicker month={month} route={route} />
            {teacher && !!people.length && (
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
            <MonthGrid
              month={month}
              current={current}
              selected={day}
              counts={lessons.isSuccess ? counts : null}
              pick={pick}
            />
            <div className="inline between">
              {current.startsWith(month) ? (
                <button className="link" onClick={() => pick(current)}>
                  Сегодня
                </button>
              ) : (
                <a href={'#' + route(current.slice(0, 7))}>Текущий месяц</a>
              )}
              <button className="link" onClick={() => pick('')}>
                Весь месяц
              </button>
            </div>
          </section>
          <section ref={agenda} className="paper stack calendar-list" aria-label="Список занятий">
            <Remote query={lessons}>
              {(items) => {
                const shown = day
                  ? items.filter((item) => local(item.start, zone).startsWith(day))
                  : items;
                const series = new Map<number, TeacherLesson[]>();
                for (const item of items)
                  if (teacher && 'series_id' in item && item.series_id && item.status === 'planned')
                    series.set(item.series_id, [...(series.get(item.series_id) ?? []), item]);
                return (
                  <>
                    <div className="inline between" aria-live="polite">
                      <h2>{day ? weekdayFormat.format(new Date(day)) : 'Занятия за месяц'}</h2>
                      <span className="badge">{shown.length}</span>
                    </div>
                    {!shown.length && (
                      <Empty>
                        <CalendarDays />{' '}
                        {day ? 'На этот день занятий нет.' : 'В этом месяце пока нет уроков.'}
                      </Empty>
                    )}
                    {shown.map((item) => (
                      <article key={item.id} className={teacher ? 'entry' : 'entry calendar-lesson'}>
                        <div className="row">
                          <div>
                            <small>
                              {dateLabel(item.start, zone)} · {item.duration} мин
                            </small>
                            <h3>
                              <a href={'#lesson/' + item.id}>{item.title || 'Без темы'}</a>
                            </h3>
                            <small>
                              {[
                                people.find((person) => person.id === item.student_id)?.name,
                                teacher &&
                                  'series_id' in item &&
                                  item.series_id &&
                                  'Серия №' + item.series_id,
                                statusName(item.status),
                                'published' in item && !item.published && 'Скрыто',
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </small>
                          </div>
                          {teacher ? (
                            <button
                              className="quiet"
                              aria-expanded={editing === item.id}
                              onClick={() => {
                                if (!editing || canLeave())
                                  setEditing(editing === item.id ? undefined : item.id);
                              }}
                            >
                              {editing === item.id ? 'Закрыть' : 'Изменить'}
                            </button>
                          ) : (
                            <ChevronRight size={17} />
                          )}
                        </div>
                        {editing === item.id && 'published' in item && (
                          <EditLesson lesson={item} zone={zone} others={items} />
                        )}
                      </article>
                    ))}
                    {Array.from(series, ([id, rows]) => (
                      <SeriesMove key={id} series={id} items={rows} zone={zone} people={people} />
                    ))}
                    {teacher && !!studentId && people.length > 1 && !!items.length && (
                      <CopyProgram lessons={items} people={people} zone={zone} source={studentId} />
                    )}
                  </>
                );
              }}
            </Remote>
          </section>
          {children}
          {teacher && (
            <Create
              people={people}
              studentId={studentId}
              month={month}
              day={day}
              mode={mode}
              changeMode={changeMode}
            />
          )}
        </div>
      )}
    </main>
  );
}
