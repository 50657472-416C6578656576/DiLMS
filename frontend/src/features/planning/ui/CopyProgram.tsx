import { useEffect, useRef, useState } from 'react';
import { Temporal } from '@js-temporal/polyfill';
import { Copy } from 'lucide-react';
import { api, read, RequestError, withKey, type Body } from '../../../shared/api/client';
import { availableData } from '../../../shared/api/queries';
import { useWarnOnLeave } from '../../../shared/lib/navigation';
import { asZoned, dateLabel, local, monthAt, today } from '../../../shared/lib/time';
import { Field, Form, Note, value } from '../../../shared/ui';
import { Dialog } from '../../../shared/ui/Dialog';
import { usePlans, type Lesson, type People } from '../api';

interface Props {
  lessons: Lesson[];
  people: People;
  source: number;
  zone: string;
  month: string;
}

type Result = { name: string; href: string; count: number };

function CopySlot({ lesson, zone, month }: { lesson: Lesson; zone: string; month: string }) {
  const [selected, setSelected] = useState(lesson.status !== 'cancelled');
  const label = (lesson.title || 'Без темы') + ' · ' + dateLabel(lesson.start, zone);
  const target = Temporal.PlainYearMonth.from(month);
  const start = Temporal.PlainDateTime.from(local(lesson.start, zone))
    .with({ year: target.year, month: target.month })
    .toString({ smallestUnit: 'minute' });
  return (
    <div className="series-date stack">
      <label>
        <input
          type="checkbox"
          name={'select' + lesson.id}
          checked={selected}
          onChange={(event) => setSelected(event.target.checked)}
        />
        {label} · {lesson.duration} мин{lesson.status === 'cancelled' && ' · отменено'}
      </label>
      <div hidden={!selected}>
        <Field
          key={month}
          name={'at' + lesson.id}
          type="datetime-local"
          disabled={!selected}
          required
          label="Время новой встречи"
          aria-label={'Время новой встречи · ' + label}
          min={month + '-01T00:00'}
          max={month + '-' + target.daysInMonth + 'T23:59'}
          defaultValue={start}
        />
      </div>
    </div>
  );
}

function CopyDialog({
  lessons,
  people,
  source,
  zone,
  month,
  onClose,
  onCopied,
}: Props & { onClose: () => void; onCopied: (result: Result) => void }) {
  const [targetMonth, setTargetMonth] = useState(() => {
    const current = today(zone).slice(0, 7);
    return monthAt(month > current ? month : current, 1);
  });
  const [target, setTarget] = useState(source);
  const sources = usePlans(source);
  const destinations = usePlans(target);
  const origin = availableData(sources)?.find((plan) => plan.month.slice(0, 7) === month);
  const recipientPlans = availableData(destinations);
  const existing = recipientPlans?.find((plan) => plan.month.slice(0, 7) === targetMonth)?.goal;
  const [chosenGoal, setChosenGoal] = useState<string>();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const goalKey = [target, targetMonth, origin?.version].join('/');
  const available = !!recipientPlans && !existing && !!origin?.goal.trim();
  const copyGoal = available && chosenGoal === goalKey;
  const [preview, setPreview] = useState<Body<'/api/v2/program-copies'>>();
  const stale =
    !!preview?.copy_goal && (!copyGoal || preview.copy_goal.source_version !== origin?.version);
  const [copying, setCopying] = useState(false);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  useWarnOnLeave(!!preview);
  useEffect(() => {
    previewHeading.current?.focus();
  }, [preview]);
  const name = (id: number) => people.find((person) => person.id === id)?.name ?? '';
  return (
    <Dialog title="Копировать программу" onClose={onClose} busy={copying}>
      <h3 data-dirty={!!preview || undefined}>
        {name(source)} · {month} · {zone}
      </h3>
      <fieldset
        disabled={copying}
        onChangeCapture={copying ? (event) => event.stopPropagation() : undefined}
      >
        <Form
          label="Проверить копию"
          disabled={copying}
          success={!!preview && !stale && 'Копия проверена'}
          refresh={false}
          onEdit={() => setPreview(undefined)}
          run={async (data) => {
            setPreview(undefined);
            const dates = lessons
              .filter((item) => data.has('select' + item.id))
              .map((item) => ({
                lesson_id: item.id,
                start: asZoned(value(data, 'at' + item.id), zone),
                duration: item.duration,
                block_ids: [],
                include_outline: data.has('outline'),
              }));
            if (!dates.length)
              throw new RequestError(422, 'calendar.no_dates', 'Выберите занятия для копирования.');
            const body = {
              source_student_id: source,
              student_id: target,
              timezone: zone,
              dates,
              ...(copyGoal && origin
                ? { copy_goal: { source_version: origin.version, text: value(data, 'goal') } }
                : {}),
            };
            const { confirmed, goal } = await read(api.POST('/api/v2/program-copy/previews', { body }));
            if (goal !== (body.copy_goal?.text ?? null)) {
              throw new RequestError(
                409,
                'calendar.goal_changed',
                'Не удалось проверить цель месяца. Обновите программу.',
              );
            }
            setPreview({ ...body, confirmed });
          }}
        >
          <label>
            Кому
            <select
              name="target"
              data-autofocus
              required
              value={target}
              onChange={(event) => {
                setTarget(Number(event.currentTarget.value));
                setChosenGoal(undefined);
              }}
            >
              {people.map((person) => (
                <option value={person.id} key={person.id}>
                  {person.name}
                </option>
              ))}
            </select>
          </label>
          <Field
            label="На какой месяц"
            name="month"
            type="month"
            required
            value={targetMonth}
            onChange={(event) => {
              if (/^\d{4}-\d{2}$/.test(event.currentTarget.value)) {
                setTargetMonth(event.currentTarget.value);
                setChosenGoal(undefined);
              }
            }}
          />
          <small>При смене месяца даты пересчитаются. Можно изменить время каждой встречи.</small>
          {(sources.isError || destinations.isError) && !available ? (
            <small>Проверить цели не удалось. Можно скопировать занятия без цели.</small>
          ) : existing ? (
            <small>Цель на этот месяц уже задана и останется прежней.</small>
          ) : available && origin ? (
            <>
              <label>
                <input
                  type="checkbox"
                  name="copy_goal"
                  checked={copyGoal}
                  onChange={(event) => setChosenGoal(event.currentTarget.checked ? goalKey : undefined)}
                />
                Скопировать цель месяца. Ученик увидит её сразу.
              </label>
              {copyGoal && (
                <Note
                  label="Цель месяца для ученика"
                  name="goal"
                  rows={3}
                  maxLength={4000}
                  required
                  value={drafts[goalKey] ?? origin.goal}
                  onChange={(event) => setDrafts({ ...drafts, [goalKey]: event.currentTarget.value })}
                />
              )}
            </>
          ) : null}
          {lessons.map((item) => (
            <CopySlot key={item.id} lesson={item} zone={zone} month={targetMonth} />
          ))}
          <label>
            <input name="outline" type="checkbox" /> Скопировать планы уроков
          </label>
          <small>
            Копируются темы и длительность. Упражнения, ответы и ссылки на встречи останутся в исходных
            занятиях.
          </small>
        </Form>
      </fieldset>
      {preview && (
        <Form
          label="Скопировать"
          replayAfterRefresh
          commandScope={preview.confirmed}
          previewError={stale && 'Программа изменилась. Проверьте копию ещё раз.'}
          run={async (_, key) => {
            setCopying(true);
            try {
              await api.POST('/api/v2/program-copies', { headers: withKey(key), body: preview });
              onCopied({
                name: name(preview.student_id),
                href: '#calendar/' + preview.student_id + '/0/' + targetMonth,
                count: preview.dates.length,
              });
            } finally {
              setCopying(false);
            }
          }}
        >
          <h3 tabIndex={-1} ref={previewHeading}>
            {name(preview.student_id)} · занятий {preview.dates.length}
          </h3>
          {preview.dates.map((date) => (
            <p key={date.lesson_id}>
              {dateLabel(date.start, zone)} · {lessons.find((item) => item.id === date.lesson_id)?.title}
            </p>
          ))}
          <p>Занятия будут скрыты до публикации.</p>
          {preview.copy_goal ? (
            <div className="hint stack">
              <strong>Ученик сразу увидит цель месяца</strong>
              <p className="phrase">{preview.copy_goal.text}</p>
            </div>
          ) : (
            <p>Цель месяца не копируется. Уже заданная цель сохранится.</p>
          )}
        </Form>
      )}
    </Dialog>
  );
}

export function CopyProgram({ onShowMonth, ...props }: Props & { onShowMonth?: () => void }) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<Result>();
  return (
    <>
      <button className="button quiet" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Copy size={17} /> Копировать программу
      </button>
      {result && !open && (
        <span className="planning-result" role="status">
          Скопировано занятий · {result.count}.{' '}
          <a
            href={result.href}
            onClick={(event) => {
              if (onShowMonth && result.href === location.hash && !event.ctrlKey && !event.metaKey) {
                event.preventDefault();
                onShowMonth();
              }
            }}
          >
            Открыть календарь · {result.name}
          </a>
        </span>
      )}
      {open && (
        <CopyDialog
          {...props}
          onClose={() => setOpen(false)}
          onCopied={(created) => {
            setResult(created);
            setOpen(false);
          }}
        />
      )}
    </>
  );
}
