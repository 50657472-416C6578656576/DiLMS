import { locale, tr } from '../../../shared/i18n';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { Temporal } from '@js-temporal/polyfill';
import { ChevronRight, CalendarDays } from 'lucide-react';
import { api, collect, read, RequestError, withKey } from '../../../shared/api/client';
import { useAccount, useRead } from '../../../shared/api/queries';
import { canLeave, go } from '../../../shared/lib/navigation';
import { local, asZoned, dateLabel, today } from '../../../shared/lib/time';
import { Field, Form, Empty, Remote, statusName, value, number } from '../../../shared/ui';
import { useLessons, type Lesson, type TeacherLesson, type People } from '../api';
import { PlanningActions } from './Create';
import { CopyProgram } from './CopyProgram';
import { Dialog } from '../../../shared/ui/Dialog';
import { toast } from '../../../shared/ui/toast';
import { MonthPicker } from '../../../shared/ui/MonthPicker';
import { MoveFollowing } from './CalendarFollowing';
import { MoveToTrash, Trash, type LoadArchived } from './CalendarTrash';
import './calendar.css';

export { MoveToTrash };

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
              {row.start ? dateLabel(row.start, zone) : tr('Дата неизвестна')} · {row.duration}
              {tr(' мин ·')} {row.status && statusName(row.status)}
            </li>
          ))}
        </ol>
      )}
    </Remote>
  );
}
const statuses = ['planned', 'completed', 'missed', 'cancelled'] as const;
export function EditLesson({
  lesson,
  others,
  zone,
  studentName,
  onClose,
}: {
  lesson: TeacherLesson;
  others: Lesson[];
  zone: string;
  studentName: string | undefined;
  onClose: () => void;
}) {
  const [history, setHistory] = useState(false);
  const [dirty, setDirty] = useState(false);
  const path = { lesson_id: lesson.id };
  const version = lesson.version;
  const now = Date.now();
  const canSwap = (item: Lesson) =>
    'published' in item && !item.published && item.status === 'planned' && Date.parse(item.start) > now;
  const swap = canSwap(lesson)
    ? others.filter(
        (other) =>
          other.student_id === lesson.student_id &&
          other.material_id !== lesson.material_id &&
          canSwap(other),
      )
    : [];
  const month = local(lesson.start, zone).slice(0, 7);
  const series = lesson.series_id && lesson.status === 'planned' ? lesson.series_id : null;
  const meetings = series
    ? others.filter(
        (item): item is TeacherLesson =>
          'series_id' in item &&
          item.series_id === series &&
          item.student_id === lesson.student_id &&
          item.status === 'planned' &&
          local(item.start, zone).startsWith(month),
      )
    : [];
  return (
    <Dialog title={tr('Настройки занятия')} onClose={onClose}>
      <div>
        <h3>{lesson.title || tr('Без темы')}</h3>
        <small>
          {studentName && studentName + ' · '}
          {zone}
        </small>
      </div>
      <Form
        version={version}
        label={tr('Изменить встречу')}
        onDirtyChange={setDirty}
        run={async (data) => {
          await api.PATCH('/api/v2/lessons/{lesson_id}', {
            params: { path },
            body: {
              expected_version: version,
              duration: number(data, 'duration'),
              start: asZoned(value(data, 'start'), zone),
              call_url: value(data, 'call_url'),
              status: statuses.find((status) => status === data.get('status')) ?? 'planned',
            },
          });
          onClose();
          toast(tr('Занятие обновлено'));
        }}
      >
        <Field
          name="start"
          type="datetime-local"
          data-autofocus
          required
          defaultValue={local(lesson.start, zone)}
        />
        <Field name="duration" type="number" min={1} max={120} required defaultValue={lesson.duration} />
        <Field name="call_url" type="url" pattern="https://.*" defaultValue={lesson.call_url} />
        <label>
          {tr('Статус')}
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
          label={tr('Обменять темы')}
          disabled={dirty}
          track={false}
          version={version}
          run={async (data, key) => {
            const other = swap.find((candidate) => candidate.id === number(data, 'other'));
            if (!other) throw Error();
            await api.POST('/api/v2/lesson-swaps', {
              headers: withKey(key),
              body: {
                first_id: lesson.id,
                first_version: version,
                second_id: other.id,
                second_version: other.version,
              },
            });
            onClose();
            toast(tr('Темы занятий поменялись местами'));
          }}
        >
          <label>
            {tr('Вторая встреча')}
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
      {dirty && (series || !!swap.length) && (
        <small>{tr('Перед переносом серии или обменом темами сохраните изменения встречи.')}</small>
      )}
      {series && (
        <MoveFollowing
          lesson={lesson}
          zone={zone}
          studentName={studentName}
          disabled={dirty}
          onMoved={onClose}
        />
      )}
      {series && (
        <SeriesMove
          series={series}
          items={meetings}
          zone={zone}
          studentName={studentName}
          disabled={dirty}
          onMoved={onClose}
        />
      )}
      <div className="inline between">
        <button className="link" aria-expanded={history} onClick={() => setHistory(!history)}>
          {tr('История')}
        </button>
        <MoveToTrash lesson={lesson} studentName={studentName} dirty={dirty} onDeleted={onClose} />
      </div>
      {history && <History id={lesson.id} zone={zone} />}
    </Dialog>
  );
}
function MoveDates({ items, zone }: { items: TeacherLesson[]; zone: string }) {
  const [individual, setIndividual] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  return (
    <>
      <p>
        {tr('Перенесутся только отмеченные занятия этого месяца. Часовой пояс · ')}
        {zone}.
      </p>
      {items.some((item) => item.individual_time) && (
        <label>
          <input
            type="checkbox"
            name="individual"
            checked={individual}
            onChange={(event) => setIndividual(event.target.checked)}
          />
          {tr('Включить индивидуальные переносы')}
        </label>
      )}
      {items.map((item) => {
        const available = !item.individual_time || individual;
        const checked = available && selected.includes(item.id);
        const name = (item.title.trim() || tr('Без темы')) + ' · ' + dateLabel(item.start, zone);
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
              {item.individual_time ? tr(' · отдельный перенос') : ''}
            </label>
            <Field
              name={'date' + item.id}
              label={tr('Новое время')}
              aria-label={tr('Новое время · ') + name}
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
  studentName,
  disabled,
  onMoved,
}: {
  series: number;
  items: TeacherLesson[];
  zone: string;
  studentName: string | undefined;
  disabled?: boolean;
  onMoved?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const first = items[0];
  const last = items.at(-1);
  if (!first || !last) return null;
  const title = tr('Перенести серию №') + series + (studentName ? ' · ' + studentName : '');
  return (
    <>
      <button
        type="button"
        className="quiet series-move"
        disabled={disabled}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {title}
        <small>
          {dateLabel(first.start, zone)}
          {first !== last && ' — ' + dateLabel(last.start, zone)}
          {' · '}
          {tr('занятий в этом месяце ')}
          {items.length}
        </small>
      </button>
      {open && (
        <Dialog title={title} onClose={() => setOpen(false)}>
          <Form
            label={tr('Подтвердить перенос')}
            version={[first.series_version, ...items.map((item) => item.id + '/' + item.version)].join(
              ',',
            )}
            run={async (form, key) => {
              const dates = items
                .filter(
                  (item) =>
                    form.has('move' + item.id) &&
                    (!item.individual_time || form.has('individual')) &&
                    value(form, 'date' + item.id) !== local(item.start, zone),
                )
                .map((item) => ({
                  lesson_id: item.id,
                  expected_version: item.version,
                  start: asZoned(value(form, 'date' + item.id), zone),
                }));
              if (!dates.length)
                throw new RequestError(
                  422,
                  'calendar.no_dates',
                  tr('Отметьте занятия и укажите новое время.'),
                );
              await api.POST('/api/v2/lesson-series/{series_id}/moves', {
                params: { path: { series_id: series } },
                headers: withKey(key),
                body: {
                  dates,
                  timezone: zone,
                  expected_version: first.series_version ?? 0,
                  include_individual: form.has('individual'),
                },
              });
              setOpen(false);
              onMoved?.();
              toast(tr('Расписание серии обновлено · перенесено занятий ') + dates.length);
            }}
          >
            <MoveDates items={items} zone={zone} />
          </Form>
        </Dialog>
      )}
    </>
  );
}
const dayFormat = new Intl.DateTimeFormat(locale, {
  timeZone: 'UTC',
  day: 'numeric',
  month: 'long',
});
const weekdayFormat = new Intl.DateTimeFormat(locale, {
  timeZone: 'UTC',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});
const shortDay = new Intl.DateTimeFormat(locale, {
  timeZone: 'UTC',
  day: 'numeric',
  month: 'short',
});

function PupilLesson({
  lesson,
  zone,
  current,
  day,
}: {
  lesson: Lesson;
  zone: string;
  current: string;
  day: string;
}) {
  const when = local(lesson.start, zone);
  const date = when.slice(0, 10);
  const time = when.slice(11);
  const detail = 'calendar-lesson-' + lesson.id;
  return (
    <article className="entry calendar-lesson">
      <div className="row pupil-row">
        <time className="pupil-time" id={detail + '-time'} dateTime={lesson.start}>
          {day ? time : date === current ? tr('Сегодня') : shortDay.format(new Date(date))}
          <small>{day ? lesson.duration + tr(' мин') : time}</small>
        </time>
        <div className="pupil-copy">
          <h3>
            <a href={'#lesson/' + lesson.id} aria-describedby={detail + '-time ' + detail}>
              {lesson.title.trim() || tr('Без темы')}
            </a>
          </h3>
          <small id={detail} className="pupil-status" data-status={lesson.status}>
            {statusName(lesson.status)}
            {!day && ' · ' + lesson.duration + tr(' мин')}
          </small>
        </div>
        <ChevronRight size={17} aria-hidden="true" />
      </div>
    </article>
  );
}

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
  cancellations,
  pick,
}: {
  month: string;
  current: string;
  selected: string;
  counts: Map<string, number> | null;
  cancellations: Map<string, number>;
  pick: (day: string) => void;
}) {
  const first = Temporal.PlainDate.from(month + '-01');
  return (
    <div className="calendar-month" role="group" aria-label={tr('Выбор дня')}>
      {[tr('Пн'), tr('Вт'), tr('Ср'), tr('Чт'), tr('Пт'), tr('Сб'), tr('Вс')].map((day) => (
        <span key={day}>{day}</span>
      ))}
      {Array.from({ length: first.daysInMonth }, (_, i) => {
        const date = first.with({ day: i + 1 }).toString();
        const count = counts?.get(date) ?? 0;
        const cancelled = cancellations.get(date) ?? 0;
        const label = dayFormat.format(new Date(date));
        return (
          <button
            key={date}
            style={i === 0 ? { gridColumnStart: first.dayOfWeek } : undefined}
            aria-label={
              counts
                ? label + tr(', занятий ') + count + (cancelled ? tr(', отменено ') + cancelled : '')
                : label
            }
            aria-pressed={selected === date}
            aria-current={date === current ? 'date' : undefined}
            onClick={() => pick(selected === date ? '' : date)}
          >
            {i + 1}
            <span className="calendar-dots" aria-hidden="true">
              {count > 3 ? count : Array.from({ length: count }, (_, n) => <i key={n} />)}
              {!!cancelled && <span className="pupil-calendar-cancelled">×</span>}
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
  loadArchived,
  action,
  children,
}: {
  studentId: number;
  month: string;
  people: People;
  loadArchived: LoadArchived;
  action: string;
  initialDay?: string;
  children?: ReactNode;
}) {
  const { timezone: zone, role, id: userId } = useAccount();
  const lessons = useLessons(studentId, zone, month);
  const [editing, setEditing] = useState<number>();
  const [trash, setTrash] = useState(false);
  const [day, setDay] = useState(() => savedDay(userId, month, initialDay));
  const agenda = useRef<HTMLElement>(null);
  useEffect(() => {
    if (day && lessons.isSuccess && window.matchMedia?.('(max-width: 860px)').matches)
      agenda.current?.querySelector('.entry, .empty')?.scrollIntoView?.({ block: 'nearest' });
  }, [day, lessons.isSuccess]);
  const [planning, setPlanning] = useState(action);
  const teacher = role === 'teacher';
  const route = (m: string, id = studentId) => 'calendar/' + id + '/0/' + m;
  const current = today(zone);
  const counts = new Map<string, number>();
  const cancellations = new Map<string, number>();
  if (lessons.isSuccess) {
    for (const item of lessons.data) {
      const date = local(item.start, zone).slice(0, 10);
      if (item.status === 'cancelled') {
        if (!teacher) cancellations.set(date, (cancellations.get(date) ?? 0) + 1);
        continue;
      }
      counts.set(date, (counts.get(date) ?? 0) + 1);
    }
  }
  // Keep the goal mounted when a selected day's lessons move ahead of it on phones.
  const goal = <Fragment key="goal">{children}</Fragment>;
  function pick(date: string) {
    if (editing && !canLeave()) return;
    history.replaceState({ ...history.state, calendarDay: date ? { userId, date } : null }, '');
    setEditing(undefined);
    setDay(date);
  }
  return (
    <main className="stack">
      <div className="inline between">
        <div>
          <div className="eyebrow">{zone}</div>
          <h1>{teacher ? tr('Календарь') : tr('Мои уроки')}</h1>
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
              {trash ? tr('К расписанию') : tr('Корзина')}
            </button>
            {!trash && (
              <PlanningActions
                people={people}
                studentId={studentId}
                month={month}
                day={day}
                action={planning}
                onAction={setPlanning}
                onShowMonth={() => pick('')}
              />
            )}
          </div>
        )}
      </div>
      {trash ? (
        <section className="paper stack">
          <h2>{tr('Корзина')}</h2>
          <Trash zone={zone} people={people} loadArchived={loadArchived} />
        </section>
      ) : (
        <div className={teacher ? 'calendar-layout' : 'calendar-layout pupil-calendar'}>
          <section aria-label={tr('Календарь на месяц')} className="paper stack calendar-picker">
            <MonthPicker month={month} route={route} />
            {teacher && !!people.length && (
              <select
                aria-label={tr('По ученику')}
                value={studentId}
                onChange={(event) => go(route(month, Number(event.target.value)))}
              >
                <option value="0">{tr('Все ученики')}</option>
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
              cancellations={cancellations}
              pick={pick}
            />
            <div className="inline between">
              {current.startsWith(month) ? (
                <button className="link" onClick={() => pick(current)}>
                  {tr('Сегодня')}
                </button>
              ) : !studentId ? (
                <a href={'#calendar/day/' + current}>{tr('Сегодня')}</a>
              ) : (
                <a href={'#' + route(current.slice(0, 7))}>{tr('Текущий месяц')}</a>
              )}
              <button className="link" onClick={() => pick('')}>
                {tr('Весь месяц')}
              </button>
            </div>
          </section>
          {!teacher && !day && goal}
          <section ref={agenda} className="paper stack calendar-list" aria-label={tr('Список занятий')}>
            <Remote query={lessons}>
              {(items) => {
                const shown = day
                  ? items.filter((item) => local(item.start, zone).startsWith(day))
                  : items;
                const cancelled = teacher
                  ? 0
                  : shown.filter((item) => item.status === 'cancelled').length;
                const selected = items.find((item) => item.id === editing);
                const series = new Map<number, TeacherLesson[]>();
                for (const item of day ? [] : items)
                  if (teacher && 'series_id' in item && item.series_id && item.status === 'planned')
                    series.set(item.series_id, [...(series.get(item.series_id) ?? []), item]);
                return (
                  <>
                    <div className="inline between" aria-live="polite">
                      <h2>{day ? weekdayFormat.format(new Date(day)) : tr('Занятия за месяц')}</h2>
                      <span className="badge">{shown.length - cancelled}</span>
                    </div>
                    {!!cancelled && (
                      <small>
                        {tr('Отменено занятий · ')}
                        {cancelled}
                      </small>
                    )}
                    {!shown.length && (
                      <Empty>
                        <CalendarDays />{' '}
                        {day ? tr('На этот день занятий нет.') : tr('В этом месяце пока нет уроков.')}
                        {!teacher && day && !!items.length && (
                          <button className="link" onClick={() => pick('')}>
                            {tr('Показать занятия за месяц')}
                          </button>
                        )}
                      </Empty>
                    )}
                    {shown.map((item) =>
                      !teacher ? (
                        <PupilLesson
                          key={item.id}
                          lesson={item}
                          zone={zone}
                          current={current}
                          day={day}
                        />
                      ) : (
                        <article key={item.id} className="entry">
                          <div className="row">
                            <div>
                              <small>
                                {dateLabel(item.start, zone)} · {item.duration}
                                {tr(' мин')}
                              </small>
                              <h3>
                                <a href={'#lesson/' + item.id}>{item.title || tr('Без темы')}</a>
                              </h3>
                              <small>
                                {[
                                  people.find((person) => person.id === item.student_id)?.name,
                                  teacher &&
                                    'series_id' in item &&
                                    item.series_id &&
                                    tr('Серия №') + item.series_id,
                                  teacher &&
                                    'individual_time' in item &&
                                    item.individual_time &&
                                    tr('Индивидуальный перенос'),
                                  statusName(item.status),
                                  'published' in item && !item.published && tr('Скрыто'),
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </small>
                            </div>
                            <button
                              className="quiet"
                              aria-haspopup="dialog"
                              onClick={() => setEditing(item.id)}
                            >
                              {tr('Изменить')}
                            </button>
                          </div>
                        </article>
                      ),
                    )}
                    {selected && 'published' in selected && (
                      <EditLesson
                        key={selected.id}
                        lesson={selected}
                        zone={zone}
                        others={items}
                        studentName={people.find((person) => person.id === selected.student_id)?.name}
                        onClose={() => setEditing(undefined)}
                      />
                    )}
                    {Array.from(series, ([id, rows]) => (
                      <SeriesMove
                        key={id}
                        series={id}
                        items={rows}
                        zone={zone}
                        studentName={people.find((person) => person.id === rows[0]?.student_id)?.name}
                      />
                    ))}
                    {teacher && !!studentId && !!items.length && (
                      <CopyProgram
                        onShowMonth={() => pick('')}
                        month={month}
                        lessons={items}
                        people={people}
                        zone={zone}
                        source={studentId}
                      />
                    )}
                  </>
                );
              }}
            </Remote>
          </section>
          {(teacher || !!day) && goal}
        </div>
      )}
    </main>
  );
}
