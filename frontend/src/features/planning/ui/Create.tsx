import { locale, tr } from '../../../shared/i18n';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Temporal } from '@js-temporal/polyfill';
import { CalendarDays, Plus, Target } from 'lucide-react';
import { api, read, RequestError, withKey, type Body } from '../../../shared/api/client';
import { useAccount, useScope } from '../../../shared/api/queries';
import { useWarnOnLeave } from '../../../shared/lib/navigation';
import { asZoned, dateLabel, today } from '../../../shared/lib/time';
import { Field, Form, Note, Remote, value, number, uiText } from '../../../shared/ui';
import { usePlans, type People } from '../api';
import { localDates, recurrence } from '../model/recurrence';
import { ConfirmDialog, Dialog } from '../../../shared/ui/Dialog';
import { MonthPicker } from '../../../shared/ui/MonthPicker';

const dateOptions = { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' } as const;
const unavailableTopic = tr('Выберите доступную тему из программы или создайте новую.');

function visibilityWarning(published?: boolean) {
  const status =
    published === true
      ? tr('Тема опубликована. Ученик сразу увидит занятие в календаре.')
      : published === false
        ? tr('Сейчас тема не опубликована. При публикации ученик увидит и это занятие.')
        : tr('Если тема уже опубликована, ученик сразу увидит занятие в календаре.');
  return status + tr(' Публикация действует на все занятия с этой темой.');
}

function expectedPublication(data: FormData) {
  return data.has('expected_published') ? data.get('expected_published') === 'true' : undefined;
}

function extraTitles(titles: string, count: number) {
  return titles
    .split('\n')
    .slice(count)
    .some((title) => title.trim());
}

function SeriesDates({ start, titles }: { start: string; titles: string }) {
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
        <legend>{tr('Дни занятий каждую неделю')}</legend>
        <small>
          {tr(
            'Чтобы изменить первый день, поменяйте дату начала. Остальные дни можно снять или добавить.',
          )}
        </small>
        <input type="hidden" name="weekday" value={firstDay} />
        <div className="days">
          {[tr('Пн'), tr('Вт'), tr('Ср'), tr('Чт'), tr('Пт'), tr('Сб'), tr('Вс')].map((day, i) => {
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
        label={tr('Количество занятий')}
        type="number"
        min={2}
        max={52}
        required
        value={count}
        onChange={(event) => setCount(event.target.value)}
      />
      {first && last && (
        <div className="series-range" aria-live="polite">
          <div>
            {tr('Начало · ')}
            {first.toLocaleString(locale, dateOptions)}
          </div>
          <div>
            {tr('Последнее занятие · ')}
            {last.toLocaleString(locale, dateOptions)}
          </div>
          {(first.month !== last.month || first.year !== last.year) && (
            <strong>{tr('Серия продолжится в следующем месяце.')}</strong>
          )}
          {extraTitles(titles, size) && (
            <p>
              {tr('Темы после строки ')}
              {size}
              {tr(' не войдут в серию. Можно увеличить число занятий.')}
            </p>
          )}
        </div>
      )}
    </>
  );
}

function Topics({
  id,
  material,
  onSelect,
}: {
  id: number;
  material: string;
  onSelect: (material: string) => void;
}) {
  const plans = usePlans(id);
  const selected = plans.data
    ?.flatMap((plan) => ('items' in plan ? plan.items : []))
    .find((topic) => String(topic.material_id) === material);
  const missing = material && !selected;
  return (
    <Remote query={plans}>
      {(items) => (
        <>
          <label>
            {tr('Из программы')}
            <select
              ref={(node) => node?.setCustomValidity(missing ? unavailableTopic : '')}
              name={missing ? undefined : 'material'}
              value={material}
              onChange={(event) => onSelect(event.target.value)}
            >
              {missing && (
                <option value={material} disabled>
                  {tr('Тема недоступна. Выберите другую')}
                </option>
              )}
              <option value="">{tr('Новая тема')}</option>
              {items.map(
                (item) =>
                  'items' in item && (
                    <optgroup key={item.id} label={item.month}>
                      {item.items.map((topic, index) => (
                        <option key={topic.material_id} value={topic.material_id}>
                          {topic.title.trim() || tr('Тема без названия №') + (index + 1)}
                        </option>
                      ))}
                    </optgroup>
                  ),
              )}
            </select>
          </label>
          {missing && <small role="alert">{unavailableTopic}</small>}
          {selected && (
            <>
              {typeof selected.published === 'boolean' && (
                <input type="hidden" name="expected_published" value={String(selected.published)} />
              )}
              <small aria-live="polite">
                {visibilityWarning(selected.published)}
                {tr(' Для отдельного черновика выберите «Новая тема».')}
              </small>
            </>
          )}
        </>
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
type Draft = { titles?: string; title?: string; callUrl?: string; material?: string };

function pupilTime(start: string, zone: string, pupilZone?: string) {
  if (!start || !pupilZone || zone === pupilZone) return null;
  try {
    return (
      <small>
        {tr('У ученика · ')}
        {dateLabel(asZoned(start, zone), pupilZone)} · {pupilZone}
      </small>
    );
  } catch {
    // The form reports invalid local times on submit.
    return null;
  }
}

export function PlanningActions({
  hideLesson = false,
  onShowMonth,
  ...props
}: PlanningProps & { hideLesson?: boolean; onShowMonth?: () => void }) {
  const { action, onAction, people } = props;
  const [created, setCreated] = useState<Created>();
  const zone = useAccount().timezone;
  if (!people.length) return <a href="#students">{tr('Сначала добавьте ученика →')}</a>;
  return (
    <>
      <button
        className="button quiet"
        aria-haspopup="dialog"
        onClick={() => !action && onAction('series')}
      >
        <CalendarDays size={17} />
        {tr(' План на месяц')}
      </button>
      {!hideLesson && (
        <button className="button" aria-haspopup="dialog" onClick={() => !action && onAction('new')}>
          <Plus size={17} />
          {tr(' Новое занятие')}
        </button>
      )}
      {created && !action && (
        <span className="planning-result" role="status">
          {created.count ? tr('Создано занятий · ') + created.count : tr('Занятие запланировано')} ·{' '}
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
            {created.count ? tr('Открыть в календаре') : tr('Открыть занятие')}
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
  const pupil = people.find((person) => person.id === student);
  const name = pupil?.name ?? '';
  const callHint = useId();
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const draft = drafts[student] ?? {};
  function editDraft(change: Draft) {
    setDrafts((all) => ({ ...all, [student]: { ...all[student], ...change } }));
  }
  const otherDrafts = Object.entries(drafts).some(
    ([id, fields]) => Number(id) !== student && Object.values(fields).some((text) => text.trim()),
  );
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
  const [goalOpen, setGoalOpen] = useState(false);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const [dateChanged, setDateChanged] = useState(false);
  const [preview, setPreview] = useState<Body<'/api/v2/lesson-series'>>();
  const discarded = [
    otherDrafts && tr('Черновики других учеников будут потеряны.'),
    preview &&
      extraTitles(draft.titles ?? '', preview.dates.length) &&
      tr('Темы сверх числа занятий будут потеряны.'),
    draft.material && draft.title?.trim() && tr('Название новой темы будет потеряно.'),
  ]
    .filter(Boolean)
    .join(' ');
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
    setDrafts({});
    onAction(series ? 'new' : 'series');
  }
  function changeMode(nextSeries: boolean) {
    if (busy || series === nextSeries) return;
    if (dirty || unconfirmed) setSwitching(true);
    else switchMode();
  }
  return (
    <Dialog
      variant="sheet"
      title={series ? tr('План на месяц') : tr('Новое занятие')}
      busy={busy}
      onClose={() => onAction('')}
    >
      <section aria-label={tr('Запланировать')} data-dirty={unconfirmed || undefined}>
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
              {tr('Урок')}
            </button>
            <button
              className={series ? 'selected' : ''}
              aria-pressed={series}
              onClick={() => changeMode(true)}
            >
              {tr('Серия')}
            </button>
          </div>
          <Form
            key={String(series)}
            disabled={busy}
            confirm={
              !series && (draft.material || discarded)
                ? (data) =>
                    [
                      tr('Добавить урок для ученика «{0}»?', name),
                      draft.material && visibilityWarning(expectedPublication(data)),
                      discarded,
                    ]
                      .filter(Boolean)
                      .join(' ')
                : ''
            }
            commandScope={startTime}
            onDirtyChange={setDirty}
            success={series ? !!preview && tr('Даты проверены') : uiText.actions.saved}
            label={
              series ? (
                tr('Проверить даты')
              ) : (
                <>
                  <Plus size={16} />
                  {tr('Добавить урок')}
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
                const published = expectedPublication(data);
                if (draft.material && !material_id)
                  throw new RequestError(422, 'calendar.material', unavailableTopic);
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
                      ...(material_id && published !== undefined
                        ? { expected_published: published }
                        : {}),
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
                  title: topics[index]?.trim() || tr('Урок ') + (index + 1),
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
              {tr('Ученик')}
              <select
                name="student"
                data-autofocus={!studentId || undefined}
                value={pupil ? student : ''}
                required
                onChange={(event) => setStudent(Number(event.currentTarget.value))}
              >
                {!pupil && (
                  <option value="" disabled>
                    {tr('Выберите активного ученика')}
                  </option>
                )}
                {people.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name}
                  </option>
                ))}
              </select>
            </label>
            {series && (
              <button
                type="button"
                className="quiet"
                aria-haspopup="dialog"
                disabled={!pupil}
                onClick={() => setGoalOpen(true)}
              >
                <Target size={17} aria-hidden />
                {tr(' Цель месяца')}
              </button>
            )}
            <Field
              name="start"
              data-autofocus={!!studentId || undefined}
              type="datetime-local"
              label={(series ? tr('Дата и время первого занятия · ') : tr('Дата и время · ')) + zone}
              required
              value={startTime}
              onChange={(event) => setStartTime(event.currentTarget.value)}
            />
            {pupilTime(startTime, zone, pupil?.timezone)}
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
                <SeriesDates start={startTime} titles={draft.titles ?? ''} />
                <Note
                  name="titles"
                  label={tr('Темы по одной на строку')}
                  placeholder={tr('Урок 1\nУрок 2')}
                  value={draft.titles ?? ''}
                  onChange={(event) => editDraft({ titles: event.target.value })}
                />
                <small>
                  {tr('До публикации занятия видите только вы.')}{' '}
                  {inCard && student === studentId && programMonth === month ? (
                    tr('Список тем можно изменить в разделе «Программа месяца» под расписанием ученика.')
                  ) : (
                    <>
                      {tr('Список тем можно изменить в')}{' '}
                      <a
                        href={busy ? undefined : '#student/' + student + '/' + programMonth}
                        aria-disabled={busy || undefined}
                      >
                        {tr('программе месяца')}
                      </a>
                      .
                    </>
                  )}
                </small>
              </>
            ) : (
              <>
                {pupil && (
                  <Topics
                    id={student}
                    material={draft.material ?? ''}
                    onSelect={(material) => editDraft({ material })}
                  />
                )}
                {!draft.material && (
                  <Field
                    name="title"
                    placeholder={tr('Название новой темы')}
                    maxLength={250}
                    value={draft.title ?? ''}
                    onChange={(event) => editDraft({ title: event.target.value })}
                  />
                )}
                <Field
                  name="call_url"
                  type="url"
                  pattern="https://.+"
                  maxLength={2048}
                  placeholder="https://"
                  aria-describedby={callHint}
                  value={draft.callUrl ?? ''}
                  onChange={(event) => editDraft({ callUrl: event.target.value })}
                />
                <small id={callHint}>
                  {tr('Оставьте поле пустым, чтобы использовать ссылку из профиля ученика.')}
                </small>
                {!draft.material && <small>{tr('До публикации занятие видите только вы.')}</small>}
              </>
            )}
          </Form>
          {series && dateChanged && <p role="alert">{tr('Дата изменилась. Проверьте даты ещё раз.')}</p>}
          {series && preview && (
            <Form
              label={tr('Подтвердить серию')}
              disabled={busy || !pupil}
              confirm={discarded ? tr('Создать серию для ученика «{0}»? {1}', name, discarded) : ''}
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
                {people.find((person) => person.id === preview.student_id)?.name}
                {tr(' · занятий')} {preview.dates.length}
              </h3>
              <p>{tr('Занятия появятся в календаре после подтверждения.')}</p>
              <ol aria-label={tr('Даты занятий')}>
                {preview.dates.map((date) => (
                  <li key={date.start}>
                    {dateLabel(date.start, zone)} · {date.title}
                    {pupil && pupil.timezone !== zone && (
                      <div>
                        <small>
                          {tr('У ученика · ')}
                          {dateLabel(date.start, pupil.timezone)}
                        </small>
                      </div>
                    )}
                  </li>
                ))}
              </ol>
            </Form>
          )}
        </fieldset>
      </section>
      {goalOpen && pupil && (
        <GoalDialog pupil={pupil} initialMonth={programMonth} onClose={() => setGoalOpen(false)} />
      )}
      {switching && (
        <ConfirmDialog
          message={tr('Сменить режим планирования? Несохранённые изменения формы будут потеряны.')}
          cancel={() => setSwitching(false)}
          accept={switchMode}
        />
      )}
    </Dialog>
  );
}

function GoalDialog({
  pupil,
  initialMonth,
  onClose,
}: {
  pupil: People[number];
  initialMonth: string;
  onClose: () => void;
}) {
  const [month, setMonth] = useState(initialMonth);
  const [nextMonth, setNextMonth] = useState<string>();
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  return (
    <Dialog title={tr('Цель месяца')} variant="sheet" onClose={onClose} busy={saving}>
      <strong>{pupil.name}</strong>
      <fieldset disabled={saving}>
        <MonthPicker
          month={month}
          onChange={(next) => {
            if (next === month || saving) return;
            if (dirty) setNextMonth(next);
            else setMonth(next);
          }}
        />
      </fieldset>
      <ProgramEditor studentId={pupil.id} month={month} goalOnly={{ setDirty, setSaving }} />
      {nextMonth && (
        <ConfirmDialog
          message={tr('Сменить месяц? Несохранённые изменения цели будут потеряны.')}
          cancel={() => setNextMonth(undefined)}
          accept={() => {
            setDirty(false);
            setMonth(nextMonth);
            setNextMonth(undefined);
          }}
        />
      )}
    </Dialog>
  );
}

export function Program({ studentId, initialMonth }: { studentId: number; initialMonth: string }) {
  const zone = useAccount().timezone;
  const month = initialMonth || today(zone).slice(0, 7);
  return (
    <section className="paper stack">
      <h2>{tr('Программа месяца')}</h2>
      <MonthPicker month={month} route={(period) => 'student/' + studentId + '/' + period} />
      <ProgramEditor studentId={studentId} month={month} />
    </section>
  );
}

function ProgramEditor({
  studentId,
  month,
  goalOnly,
}: {
  studentId: number;
  month: string;
  goalOnly?: { setDirty: (dirty: boolean) => void; setSaving: (saving: boolean) => void };
}) {
  const plans = usePlans(studentId);
  const client = useQueryClient();
  const queryKey = [...useScope(), 'plans', studentId];
  return (
    <Remote query={plans}>
      {(items) => {
        const plan = items.find((item) => item.month === month || item.month === month + '-01');
        const topics = !goalOnly && plan && 'items' in plan ? plan.items : [];
        return (
          <Form
            key={studentId + '/' + month}
            showOnEdit
            {...(goalOnly && {
              label: tr('Сохранить цель'),
              success: tr('Цель сохранена'),
              onDirtyChange: goalOnly.setDirty,
            })}
            version={plan?.version ?? null}
            compare={
              <>
                <p className="hint">
                  {tr('Цель на сервере · ')}
                  {plan?.goal || tr('Пусто')}
                </p>
                {!goalOnly && (
                  <p>{tr('Проверьте обновлённый список тем выше. Новые строки добавятся к нему.')}</p>
                )}
              </>
            }
            run={async (data) => {
              const remaining = topics
                .filter((topic) => !data.has('remove' + topic.material_id))
                .map((topic) => ({ material_id: topic.material_id, title: topic.title }));
              const added = value(data, 'topics')
                .split('\n')
                .map((line, index) => {
                  const title = line.trim();
                  if (Array.from(title).length > 250)
                    throw new RequestError(
                      422,
                      'plan.title',
                      tr('Строка {0} длиннее 250 символов. Сократите тему.', index + 1),
                      0,
                      ['topics'],
                    );
                  return title;
                })
                .filter(Boolean)
                .map((title) => ({ title }));
              const changed = !goalOnly && (added.length > 0 || remaining.length !== topics.length);
              if (changed && remaining.length + added.length > 100)
                throw new RequestError(
                  422,
                  'plan.limit',
                  tr('В программе можно сохранить до 100 тем. Уберите лишние строки или темы.'),
                  0,
                  ['topics'],
                );
              goalOnly?.setSaving(true);
              try {
                const saved = await read(
                  api.PUT('/api/v2/students/{student_id}/plans/{month}', {
                    params: { path: { student_id: studentId, month } },
                    body: {
                      expected_version: plan?.version ?? null,
                      goal: value(data, 'goal'),
                      ...(changed ? { items: [...remaining, ...added] } : {}),
                    },
                  }),
                );
                // Use the returned ids and version even if the subsequent list refresh fails.
                await client.cancelQueries({ queryKey });
                client.setQueryData<typeof items>(queryKey, (current) => {
                  if (!current || saved.month !== month) return current;
                  const previous = current.find((item) => item.month.slice(0, 7) === month);
                  if (previous && previous.version >= saved.version) return current;
                  return previous
                    ? current.map((item) => (item === previous ? saved : item))
                    : [saved, ...current].sort((a, b) => b.month.localeCompare(a.month));
                });
              } finally {
                goalOnly?.setSaving(false);
              }
            }}
          >
            <Note
              name="goal"
              label={tr('Цель месяца')}
              defaultValue={plan?.goal}
              maxLength={4000}
              placeholder={tr('Например, провести интервью на английском')}
            />
            <small>{tr('После сохранения ученик увидит цель при следующем открытии календаря.')}</small>
            {!goalOnly && (
              <>
                <h3>
                  {tr('Темы месяца · ')}
                  {topics.length}
                </h3>
                <small>
                  {tr(
                    'Список тем виден только вам. Ученик увидит в календаре все занятия с опубликованной темой.',
                  )}
                </small>
                {topics.length > 0 && (
                  <>
                    {topics.map((topic, index) => (
                      <label key={topic.material_id}>
                        <input type="checkbox" name={'remove' + topic.material_id} />
                        {tr('Убрать из программы тему №')}
                        {index + 1} {tr('«{0}»', topic.title.trim() || tr('Без названия'))}
                      </label>
                    ))}
                    <small>{tr('Уже созданные уроки сохранятся.')}</small>
                  </>
                )}
                <Note name="topics" label={tr('Добавить темы по одной на строку')} />
                <small>{tr('До 250 символов на тему и до 100 тем в программе.')}</small>
              </>
            )}
          </Form>
        );
      }}
    </Remote>
  );
}
