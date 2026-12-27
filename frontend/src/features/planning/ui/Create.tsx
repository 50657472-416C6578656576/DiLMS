import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { api, read, withKey, type Body } from '../../../shared/api/client';
import { useAccount } from '../../../shared/api/queries';
import { go, useWarnOnLeave } from '../../../shared/lib/navigation';
import { asZoned, dateLabel, today } from '../../../shared/lib/time';
import { Field, Form, Note, Remote, value, number } from '../../../shared/ui';
import { usePlans, type People } from '../api';
import { recurrence } from '../model/recurrence';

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
                    {item.items.map((topic) => (
                      <option key={topic.material_id} value={topic.material_id}>
                        {topic.title}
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
export function Create({
  people,
  studentId,
  month,
  day,
  mode,
  changeMode,
}: {
  people: People;
  studentId: number;
  month: string;
  day: string;
  mode: { series: boolean; focus: boolean };
  changeMode: (series: boolean) => void;
}) {
  const user = useAccount();
  const zone = user.timezone;
  const [student, setStudent] = useState(studentId || people[0]?.id || 0);
  const { series } = mode;
  const panel = useRef<HTMLElement>(null);
  const revision = useRef(0);
  const [dateChanged, setDateChanged] = useState(false);
  const [preview, setPreview] = useState<Body<'/api/v2/lesson-series'>>();
  const current = today(zone);
  const base = (current.startsWith(month) ? current : month + '-01') + 'T10:00';
  const [startTime, setStartTime] = useState(base);
  useWarnOnLeave(!!preview);
  useEffect(() => {
    if (!mode.focus || !panel.current) return;
    panel.current.scrollIntoView?.({ block: 'start' });
    const target = studentId ? 'input[name="start"]' : 'select[name="student"]';
    panel.current.querySelector<HTMLElement>(target)?.focus({ preventScroll: true });
  }, [mode, studentId]);
  useLayoutEffect(() => {
    if (day) setStartTime((value) => day + (value.slice(10) || 'T10:00'));
    setPreview(undefined);
    // The calendar can change the date or unmount this panel while a request is pending.
    return () => {
      revision.current++;
    };
  }, [day, series]);
  function show(start: string) {
    setPreview(undefined);
    go('calendar/' + student + '/0/' + start.slice(0, 7));
  }
  if (!people.length)
    return (
      <a className="calendar-create" href="#students">
        Сначала добавьте ученика →
      </a>
    );
  return (
    <section className="paper stack calendar-create" ref={panel} aria-label="Запланировать">
      <h2>Запланировать</h2>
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
        commandScope={startTime}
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
        reset={!series}
        refresh={!series}
        run={async (data, key) => {
          setDateChanged(false);
          const requested = revision.current;
          const start = value(data, 'start');
          const duration = number(data, 'duration');
          if (!series) {
            const material_id = number(data, 'material') || null;
            await api.POST('/api/v2/lessons', {
              headers: withKey(key),
              body: {
                student_id: student,
                title: value(data, 'title'),
                start: asZoned(start, zone),
                duration,
                call_url: value(data, 'call_url'),
                material_id,
              },
            });
            if (requested === revision.current) show(start);
          } else {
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
        }}
      >
        <label>
          Ученик
          <select
            name="student"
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
          type="datetime-local"
          label={'Дата и время · ' + zone}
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
            <div className="days">
              {['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((day, i) => (
                <label key={day}>
                  <input
                    name="weekday"
                    type="checkbox"
                    value={i + 1}
                    defaultChecked={i === 1 || i === 3}
                  />
                  {day}
                </label>
              ))}
            </div>
            <Field
              name="count"
              label="Количество занятий"
              type="number"
              min={2}
              max={52}
              required
              defaultValue={8}
            />
            <Note
              name="titles"
              label="Темы по одной на строку"
              placeholder="Урок 1&#10;Урок 2"
            />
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
          run={async (_, key) => {
            const requested = revision.current;
            await api.POST('/api/v2/lesson-series', { body: preview, headers: withKey(key) });
            if (requested === revision.current) show(preview.dates[0]?.start ?? base);
          }}
        >
          <ol>
            {preview.dates.map((date) => (
              <li key={date.start}>
                {dateLabel(date.start, zone)} · {date.title}
              </li>
            ))}
          </ol>
        </Form>
      )}
    </section>
  );
}

export function Program({ studentId, initialMonth }: { studentId: number; initialMonth: string }) {
  const zone = useAccount().timezone;
  const month = initialMonth || today(zone).slice(0, 7);
  const plans = usePlans(studentId);
  return (
    <section className="paper stack">
      <h2>Программа</h2>
      <Field
        name="month"
        label="Месяц"
        type="month"
        value={month}
        onChange={(event) => {
          if (event.target.value) go('student/' + studentId + '/' + event.target.value);
        }}
      />
      <Remote query={plans}>
        {(items) => {
          const plan = items.find((item) => item.month === month || item.month === month + '-01');
          const topics = plan && 'items' in plan ? plan.items : [];
          return (
            <Form
              key={month}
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
              <Note name="goal" label="Цель месяца" defaultValue={plan?.goal} />
              {topics.length > 0 && (
                <>
                  <h3>Темы месяца</h3>
                  {topics.map((topic) => (
                    <label key={topic.material_id}>
                      <input type="checkbox" name={'remove' + topic.material_id} /> Убрать «{topic.title}
                      »
                    </label>
                  ))}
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
