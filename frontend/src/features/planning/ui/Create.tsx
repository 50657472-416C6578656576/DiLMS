import { useLayoutEffect, useRef, useState } from 'react';
import { Temporal } from '@js-temporal/polyfill';
import { CalendarDays, Plus } from 'lucide-react';
import { api, read, withKey, type Body } from '../../../shared/api/client';
import { useAccount } from '../../../shared/api/queries';
import { useWarnOnLeave } from '../../../shared/lib/navigation';
import { asZoned, dateLabel, today } from '../../../shared/lib/time';
import { Field, Form, Note, Remote, value, number, ru } from '../../../shared/ui';
import { usePlans, type People } from '../api';
import { localDates, recurrence } from '../model/recurrence';
import { ConfirmDialog, Dialog } from '../../../shared/ui/Dialog';
import { MonthPicker } from '../../../shared/ui/MonthPicker';

const dateOptions = { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' } as const;

function SeriesDates({ start }: { start: string }) {
  const [extras, setExtras] = useState<number[]>();
  const [count, setCount] = useState('8');
  const firstDay = /^\d{4}-/.test(start) ? Temporal.PlainDateTime.from(start).dayOfWeek : 0;
  const weekdays = extras ?? (firstDay ? [((firstDay + 2) % 7) + 1] : []);
  const size = Number(count);
  const dates =
    firstDay && Number.isInteger(size) && size >= 2 && size <= 52
      ? localDates(start, [firstDay, ...weekdays], size)
      : [];
  const first = dates[0];
  const last = dates.at(-1);
  return (
    <>
      <fieldset className="series-days">
        <legend>Дни занятий каждую неделю</legend>
        <small>
          Чтобы изменить первый день, поменяйте дату начала. Остальные дни можно снять или добавить.
        </small>
        <input type="hidden" name="weekday" value={firstDay} />
        <div className="days">
          {['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((day, i) => {
            const weekday = i + 1;
            return (
              <label key={day}>
                <input
                  type="checkbox"
                  name="weekday"
                  value={weekday}
                  disabled={weekday === firstDay}
                  checked={weekday === firstDay || weekdays.includes(weekday)}
                  onChange={(event) =>
                    setExtras(
                      event.target.checked
                        ? [...weekdays, weekday]
                        : weekdays.filter((value) => value !== weekday),
                    )
                  }
                />
                {day}
              </label>
            );
          })}
        </div>
      </fieldset>
      <Field
        name="count"
        label="Количество занятий"
        type="number"
        min={2}
        max={52}
        required
        value={count}
        onChange={(event) => setCount(event.target.value)}
      />
      {first && last && (
        <div className="series-range" aria-live="polite">
          <div>Начало · {first.toLocaleString('ru-RU', dateOptions)}</div>
          <div>Последнее занятие · {last.toLocaleString('ru-RU', dateOptions)}</div>
          {(first.month !== last.month || first.year !== last.year) && (
            <strong>Серия продолжится в следующем месяце.</strong>
          )}
        </div>
      )}
    </>
  );
}

function Topics({ id }: { id: number }) {
  const plans = usePlans(id);
  return (
    <Remote query={plans}>
      {(items) => (
        <label>
          Из программы
          <select name="material">
            <option value="">Новая тема</option>
            {items.map(
              (item) =>
                'items' in item && (
                  <optgroup key={item.id} label={item.month}>
                    {item.items.map((topic, index) => (
                      <option key={topic.material_id} value={topic.material_id}>
                        {topic.title.trim() || 'Тема без названия №' + (index + 1)}
                      </option>
                    ))}
                  </optgroup>
                ),
            )}
          </select>
        </label>
      )}
    </Remote>
  );
}
interface PlanningProps {
  people: People;
  studentId: number;
  month: string;
  day?: string;
  inCard?: boolean;
  action: string;
  onAction: (action: string) => void;
}

type Created = { name: string; start: string; href: string; count?: number };

export function PlanningActions({
  hideLesson = false,
  onShowMonth,
  ...props
}: PlanningProps & { hideLesson?: boolean; onShowMonth?: () => void }) {
  const { action, onAction, people } = props;
  const [created, setCreated] = useState<Created>();
  const zone = useAccount().timezone;
  if (!people.length) return <a href="#students">Сначала добавьте ученика →</a>;
  return (
    <>
      <button
        className="button quiet"
        aria-haspopup="dialog"
        onClick={() => !action && onAction('series')}
      >
        <CalendarDays size={17} /> План на месяц
      </button>
      {!hideLesson && (
        <button className="button" aria-haspopup="dialog" onClick={() => !action && onAction('new')}>
          <Plus size={17} /> Новое занятие
        </button>
      )}
      {created && !action && (
        <span className="planning-result" role="status">
          {created.count ? 'Создано занятий · ' + created.count : 'Занятие запланировано'} ·{' '}
          {created.name} · {dateLabel(created.start, zone)}.{' '}
          <a
            href={created.href}
            onClick={(event) => {
              if (onShowMonth && created.href === location.hash && !event.ctrlKey && !event.metaKey) {
                event.preventDefault();
                onShowMonth();
              }
            }}
          >
            {created.count ? 'Открыть в календаре' : 'Открыть занятие'}
          </a>
        </span>
      )}
      {action && (
        <Create
          {...props}
          onCreated={(result) => {
            setCreated(result);
            onAction('');
          }}
        />
      )}
    </>
  );
}

function Create({
  people,
  studentId,
  month,
  day,
  inCard,
  action,
  onAction,
  onCreated,
}: PlanningProps & { onCreated: (result: Created) => void }) {
  const user = useAccount();
  const zone = user.timezone;
  const [student, setStudent] = useState(studentId || people[0]?.id || 0);
  const series = action === 'series';
  const name = people.find((person) => person.id === student)?.name ?? '';
  const revision = useRef(0);
  const [pending, setPending] = useState<'preview' | 'create'>();
  const busy = !!pending;

  function lockPlanning(
    phase: 'preview' | 'create',
    command: (data: FormData, key: string) => Promise<void>,
  ) {
    return async (data: FormData, key: string) => {
      setPending(phase);
      try {
        await command(data, key);
      } finally {
        setPending(undefined);
      }
    };
  }

  const [dirty, setDirty] = useState(false);
  const [switching, setSwitching] = useState(false);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const [dateChanged, setDateChanged] = useState(false);
  const [preview, setPreview] = useState<Body<'/api/v2/lesson-series'>>();
  const [unconfirmed, setUnconfirmed] = useState(false);
  const current = today(zone);
  const base = (current.startsWith(month) ? current : month + '-01') + 'T10:00';
  const [startTime, setStartTime] = useState(day ? day + 'T10:00' : base);
  const programMonth = startTime.slice(0, 7) || month;
  // Checking dates clears the form's dirty flag, but the series is still a draft.
  useWarnOnLeave(series && unconfirmed);
  useLayoutEffect(() => {
    previewHeading.current?.focus();
  }, [preview]);
  // A new day may invalidate a preview, but must never replace a submitted command or its retry.
  useLayoutEffect(() => {
    if (day && pending !== 'create') setStartTime((value) => day + (value.slice(10) || 'T10:00'));
  }, [day]);
  useLayoutEffect(() => {
    if (pending === 'create') return;
    revision.current++;
    if (!series) {
      setUnconfirmed(false);
      setDateChanged(false);
    } else if (preview) setDateChanged(true);
    setPreview(undefined);
  }, [day, series]);
  useLayoutEffect(
    () => () => {
      revision.current++;
    },
    [],
  );
  function switchMode() {
    setSwitching(false);
    setDirty(false);
    onAction(series ? 'new' : 'series');
  }
  function changeMode(nextSeries: boolean) {
    if (busy || series === nextSeries) return;
    if (dirty || unconfirmed) setSwitching(true);
    else switchMode();
  }
  return (
    <Dialog title={series ? 'План на месяц' : 'Новое занятие'} busy={busy} onClose={() => onAction('')}>
      <section aria-label="Запланировать" data-dirty={unconfirmed || undefined}>
        <fieldset
          className="stack"
          disabled={busy}
          onChangeCapture={busy ? (event) => event.stopPropagation() : undefined}
        >
          <div className="segments">
            <button
              className={!series ? 'selected' : ''}
              aria-pressed={!series}
              onClick={() => changeMode(false)}
            >
              Урок
            </button>
            <button
              className={series ? 'selected' : ''}
              aria-pressed={series}
              onClick={() => changeMode(true)}
            >
              Серия
            </button>
          </div>
          <Form
            key={String(series)}
            disabled={busy}
            commandScope={startTime}
            onDirtyChange={setDirty}
            success={series ? !!preview && 'Даты проверены' : ru.actions.saved}
            label={
              series ? (
                'Проверить даты'
              ) : (
                <>
                  <Plus size={16} />
                  Добавить урок
                </>
              )
            }
            onEdit={() => {
              revision.current++;
              setDateChanged(false);
              setPreview(undefined);
            }}
            refresh={!series}
            run={lockPlanning(series ? 'preview' : 'create', async (data, key) => {
              setDateChanged(false);
              const requested = revision.current;
              const start = value(data, 'start');
              const duration = number(data, 'duration');
              if (!series) {
                const material_id = number(data, 'material') || null;
                const lesson = await read(
                  api.POST('/api/v2/lessons', {
                    headers: withKey(key),
                    body: {
                      student_id: student,
                      title: value(data, 'title'),
                      start: asZoned(start, zone),
                      duration,
                      call_url: value(data, 'call_url'),
                      material_id,
                    },
                  }),
                );
                if (requested === revision.current)
                  onCreated({ name, start: lesson.start, href: '#lesson/' + lesson.id });
              } else {
                setUnconfirmed(true);
                const topics = value(data, 'titles').split('\n');
                const dates = recurrence(
                  start,
                  zone,
                  data.getAll('weekday').map(Number),
                  number(data, 'count'),
                ).map((time, index) => ({
                  start: time,
                  duration,
                  title: topics[index]?.trim() || 'Урок ' + (index + 1),
                }));
                const body = { student_id: student, timezone: zone, dates };
                try {
                  const { confirmed } = await read(api.POST('/api/v2/lesson-series/previews', { body }));
                  if (requested === revision.current) setPreview({ ...body, confirmed });
                } catch (cause) {
                  if (requested === revision.current) throw cause;
                }
                if (requested !== revision.current) setDateChanged(true);
              }
            })}
          >
            <label>
              Ученик
              <select
                name="student"
                data-autofocus={!studentId || undefined}
                value={student}
                required
                onChange={(event) => setStudent(Number(event.currentTarget.value))}
              >
                {people.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name}
                  </option>
                ))}
              </select>
            </label>
            <Field
              name="start"
              data-autofocus={!!studentId || undefined}
              type="datetime-local"
              label={(series ? 'Дата и время первого занятия · ' : 'Дата и время · ') + zone}
              required
              value={startTime}
              onChange={(event) => setStartTime(event.currentTarget.value)}
            />
            <Field
              name="duration"
              type="number"
              min={1}
              max={120}
              required
              defaultValue={'studio' in user ? user.studio.duration : 60}
            />
            {series ? (
              <>
                <SeriesDates start={startTime} />
                <Note
                  name="titles"
                  label="Темы по одной на строку"
                  placeholder="Урок 1&#10;Урок 2"
                />
                <small>
                  До публикации занятия видите только вы.{' '}
                  {inCard && student === studentId && programMonth === month ? (
                    'Цель и список тем можно изменить в разделе «Программа месяца» под расписанием ученика.'
                  ) : (
                    <>
                      Цель и список тем можно изменить в{' '}
                      <a
                        href={busy ? undefined : '#student/' + student + '/' + programMonth}
                        aria-disabled={busy || undefined}
                      >
                        программе месяца
                      </a>
                      .
                    </>
                  )}
                </small>
              </>
            ) : (
              <>
                <Topics id={student} />
                <Field name="title" placeholder="Название новой темы" />
                <Field
                  name="call_url"
                  type="url"
                  pattern="https://.*"
                  key={student}
                  defaultValue={people.find((person) => person.id === student)?.call_url}
                />
              </>
            )}
          </Form>
          {series && dateChanged && <p role="alert">Дата изменилась. Проверьте даты ещё раз.</p>}
          {series && preview && (
            <Form
              label="Подтвердить серию"
              disabled={busy}
              run={lockPlanning('create', async (_, key) => {
                const requested = revision.current;
                await api.POST('/api/v2/lesson-series', { body: preview, headers: withKey(key) });
                const start = preview.dates[0]?.start;
                if (requested === revision.current && start)
                  onCreated({
                    name,
                    start,
                    count: preview.dates.length,
                    href: '#calendar/' + preview.student_id + '/0/' + start.slice(0, 7),
                  });
              })}
            >
              <h3 tabIndex={-1} ref={previewHeading}>
                {people.find((person) => person.id === preview.student_id)?.name} · занятий{' '}
                {preview.dates.length}
              </h3>
              <p>Занятия появятся в календаре после подтверждения.</p>
              <ol aria-label="Даты занятий">
                {preview.dates.map((date) => (
                  <li key={date.start}>
                    {dateLabel(date.start, zone)} · {date.title}
                  </li>
                ))}
              </ol>
            </Form>
          )}
        </fieldset>
      </section>
      {switching && (
        <ConfirmDialog
          message="Сменить режим планирования? Несохранённые изменения формы будут потеряны."
          cancel={() => setSwitching(false)}
          accept={switchMode}
        />
      )}
    </Dialog>
  );
}

export function Program({ studentId, initialMonth }: { studentId: number; initialMonth: string }) {
  const zone = useAccount().timezone;
  const month = initialMonth || today(zone).slice(0, 7);
  const plans = usePlans(studentId);
  return (
    <section className="paper stack">
      <h2>Программа месяца</h2>
      <MonthPicker month={month} route={(period) => 'student/' + studentId + '/' + period} />
      <Remote query={plans}>
        {(items) => {
          const plan = items.find((item) => item.month === month || item.month === month + '-01');
          const topics = plan && 'items' in plan ? plan.items : [];
          return (
            <Form
              key={month}
              showOnEdit
              version={plan?.version ?? null}
              compare={<p>На сервере · {plan?.goal || 'Пусто'}</p>}
              run={(data) => {
                const remaining = topics
                  .filter((topic) => !data.has('remove' + topic.material_id))
                  .map((topic) => ({ material_id: topic.material_id, title: topic.title }));
                const added = value(data, 'topics')
                  .split('\n')
                  .map((title) => title.trim())
                  .filter(Boolean)
                  .map((title) => ({ title }));
                return api.PUT('/api/v2/students/{student_id}/plans/{month}', {
                  params: { path: { student_id: studentId, month } },
                  body: {
                    expected_version: plan?.version ?? null,
                    goal: value(data, 'goal'),
                    items: [...remaining, ...added],
                  },
                });
              }}
            >
              <Note name="goal" label="Цель месяца" defaultValue={plan?.goal} maxLength={4000} />
              <small>После сохранения ученик увидит цель в своём календаре.</small>
              <h3>Темы месяца</h3>
              <small>
                Список тем виден только вам. Чтобы ученик увидел тему, выберите её при создании урока и
                опубликуйте урок.
              </small>
              {topics.length > 0 && (
                <>
                  {topics.map((topic, index) => (
                    <label key={topic.material_id}>
                      <input type="checkbox" name={'remove' + topic.material_id} />
                      Убрать из программы тему №{index + 1} «{topic.title.trim() || 'Без названия'}»
                    </label>
                  ))}
                  <small>Уже созданные уроки сохранятся.</small>
                </>
              )}
              <Note name="topics" label="Добавить темы по одной на строку" />
            </Form>
          );
        }}
      </Remote>
    </section>
  );
}
