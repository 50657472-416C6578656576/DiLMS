import { tr } from '../../../shared/i18n';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Temporal } from '@js-temporal/polyfill';
import { Copy } from 'lucide-react';
import { api, read, RequestError, withKey, type Body, type Read } from '../../../shared/api/client';
import { availableData, useRead, useRefresh } from '../../../shared/api/queries';
import { useWarnOnLeave } from '../../../shared/lib/navigation';
import { asZoned, dateLabel, local, monthAt, today } from '../../../shared/lib/time';
import { Field, Form, Note, Remote, value } from '../../../shared/ui';
import { Dialog } from '../../../shared/ui/Dialog';
import { OutlineFields, readOutline } from '../../../shared/ui/OutlineFields';
import { usePlans, type Lesson, type People } from '../api';

interface Props {
  lessons: Lesson[];
  people: People;
  source: number;
  zone: string;
  month: string;
}

type Result = { name: string; href: string; count: number; month: string };
type Outline = Read<'/api/v2/lessons/{lesson_id}/outline'>;
type Preview = {
  body: Body<'/api/v2/program-copies'>;
  titles: string[];
  recipient: People[number];
  month: string;
};

function toggle(ids: number[], id: number) {
  return ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id];
}

function CopyOutline({
  lesson,
  included,
  draft,
  onToggle,
  onEdit,
}: {
  lesson: Lesson;
  included: boolean;
  draft: Outline | undefined;
  onToggle: () => void;
  onEdit: (outline: Outline | undefined) => void;
}) {
  const [opened, setOpened] = useState(false);
  const query = useRead(
    ['copy-outline', lesson.id, lesson.material_id],
    (signal) =>
      read(
        api.GET('/api/v2/lessons/{lesson_id}/outline', {
          params: { path: { lesson_id: lesson.id } },
          signal,
        }),
      ),
    undefined,
    opened,
  );
  const prefix = 'copy' + lesson.id + '-';
  return (
    <details
      onToggle={(event) => {
        if (event.currentTarget.open) setOpened(true);
      }}
    >
      <summary>
        {tr('Адаптировать план урока')}
        {included && tr(' · копируется')}
      </summary>
      <label>
        <input type="checkbox" checked={included} onChange={onToggle} />
        {tr('Скопировать план этого урока')}
      </label>
      {opened && (
        <Remote query={query}>
          {(source) => {
            if (source.material_id !== lesson.material_id)
              return <p role="alert">{tr('Тема изменилась. Обновите список занятий.')}</p>;
            const plan = draft ?? source;
            const stale = plan.version !== source.version || plan.material_id !== source.material_id;
            return (
              <div className="stack">
                <small>{tr('План виден только вам. Правки попадут только в копию.')}</small>
                {stale && (
                  <div role="alert">
                    {tr('Исходный план изменился.')}
                    <button type="button" className="quiet" onClick={() => onEdit(undefined)}>
                      {tr('Загрузить новый план вместо правок')}
                    </button>
                  </div>
                )}
                <div
                  className="stack"
                  key={plan.material_id + '/' + plan.version}
                  onChange={(event) => {
                    if (event.target instanceof HTMLTextAreaElement && event.target.form) {
                      const outline = readOutline(new FormData(event.target.form), plan.outline, prefix);
                      onEdit({ ...plan, outline });
                    }
                  }}
                >
                  <OutlineFields outline={plan.outline} prefix={prefix} />
                </div>
              </div>
            );
          }}
        </Remote>
      )}
    </details>
  );
}

function CopySlot({
  lesson,
  zone,
  month,
  selected,
  onToggle,
  recipient,
  children,
}: {
  lesson: Lesson;
  zone: string;
  month: string;
  selected: boolean;
  onToggle: () => void;
  recipient: number;
  children: ReactNode;
}) {
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [time, setTime] = useState('');
  const [titles, setTitles] = useState<Record<number, string>>({});
  const label = (lesson.title.trim() || tr('Без темы')) + ' · ' + dateLabel(lesson.start, zone);
  const target = Temporal.PlainYearMonth.from(month);
  const start = Temporal.PlainDateTime.from(local(lesson.start, zone))
    .with({ year: target.year, month: target.month })
    .toString({ smallestUnit: 'minute' });
  return (
    <div className="series-date stack">
      <label>
        <input type="checkbox" name={'select' + lesson.id} checked={selected} onChange={onToggle} />
        {label} · {lesson.duration}
        {tr(' мин')}
        {lesson.status === 'cancelled' && tr(' · отменено')}
      </label>
      <fieldset className="stack" hidden={!selected} disabled={!selected}>
        <Field
          name={'at' + lesson.id}
          type="datetime-local"
          required
          label={tr('Время новой встречи')}
          aria-label={tr('Время новой встречи · ') + label}
          min={month + '-01T00:00'}
          max={month + '-' + target.daysInMonth + 'T23:59'}
          value={edits[month] ?? (time ? start.slice(0, 11) + time : start)}
          onChange={(event) => {
            const next = event.target.value;
            setEdits({ ...edits, [month]: next });
            if (next) setTime(next.slice(11));
          }}
        />
        <Field
          name={'title' + lesson.id}
          label={tr('Тема урока')}
          aria-label={tr('Тема урока · ') + label}
          maxLength={250}
          value={titles[recipient] ?? lesson.title}
          onChange={(event) => setTitles({ ...titles, [recipient]: event.currentTarget.value })}
        />
        {children}
      </fieldset>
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
  const recipient = people.find((person) => person.id === target);
  const recipientField = useRef<HTMLSelectElement>(null);
  const [selected, setSelected] = useState(() =>
    lessons.filter((lesson) => lesson.status !== 'cancelled').map((lesson) => lesson.id),
  );
  const chosen = lessons.filter((lesson) => selected.includes(lesson.id));
  const all = chosen.length === lessons.length;
  const [outlines, setOutlines] = useState<number[]>([]);
  const [edits, setEdits] = useState<Record<string, Outline | undefined>>({});
  const refresh = useRefresh();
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
  const [preview, setPreview] = useState<Preview>();
  const [rejected, setRejected] = useState(false);
  const stale =
    rejected ||
    !recipient ||
    (!!preview?.body.copy_goal &&
      (!copyGoal || preview.body.copy_goal.source_version !== origin?.version));
  const [copying, setCopying] = useState(false);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  useWarnOnLeave(!!preview);
  useEffect(() => {
    previewHeading.current?.focus();
  }, [preview]);
  return (
    <Dialog title={tr('Копировать программу')} variant="sheet" onClose={onClose} busy={copying}>
      <h3 data-dirty={!!preview || undefined}>
        {tr('Из программы · ')}
        {people.find((person) => person.id === source)?.name} · {month}
      </h3>
      <fieldset
        disabled={copying}
        onChangeCapture={copying ? (event) => event.stopPropagation() : undefined}
      >
        <Form
          label={tr('Проверить копию')}
          disabled={copying || !recipient}
          success={!!preview && !stale && tr('Копия проверена')}
          refresh={false}
          onEdit={() => setPreview(undefined)}
          run={async (data) => {
            setPreview(undefined);
            if (!recipient) return;
            const dates = chosen.map((item) => {
              const title = value(data, 'title' + item.id).trim();
              if (!title && item.title.trim())
                throw new RequestError(422, 'calendar.title', tr('Укажите тему урока.'), 0, [
                  'title' + item.id,
                ]);
              const included = outlines.includes(item.id);
              const draft = included ? edits[target + '/' + item.id] : undefined;
              if (draft && draft.material_id !== item.material_id)
                throw new RequestError(
                  409,
                  'calendar.material',
                  tr('Тема изменилась. Проверьте план урока.'),
                );
              if (
                draft &&
                (draft.outline.length > 100 ||
                  draft.outline.some((line) => Array.from(line).length > 10000))
              )
                throw new RequestError(
                  422,
                  'calendar.outline',
                  tr('В плане урока допускается до 100 строк по 10 000 символов.'),
                );
              return {
                lesson_id: item.id,
                start: asZoned(value(data, 'at' + item.id), zone),
                duration: item.duration,
                block_ids: [],
                include_outline: included,
                ...(title && title !== item.title.trim() ? { title } : {}),
                ...(draft
                  ? {
                      outline: draft.outline,
                      outline_version: draft.version,
                      material_id: draft.material_id,
                    }
                  : {}),
              };
            });
            if (!dates.length)
              throw new RequestError(422, 'calendar.no_dates', tr('Выберите занятия для копирования.'));
            if (dates.length > 52)
              throw new RequestError(
                422,
                'calendar.too_many',
                tr('За один раз можно скопировать до 52 занятий.'),
              );
            const body = {
              source_student_id: source,
              student_id: target,
              timezone: zone,
              dates,
              ...(copyGoal && origin
                ? { copy_goal: { source_version: origin.version, text: value(data, 'goal') } }
                : {}),
            };
            const { confirmed, goal, items } = await read(
              api.POST('/api/v2/program-copy/previews', { body }),
            ).catch(async (error: unknown) => {
              if (error instanceof RequestError && error.code === 'calendar.outline_changed')
                await refresh('copy-outline');
              throw error;
            });
            if (goal !== (body.copy_goal?.text ?? null)) {
              throw new RequestError(
                409,
                'calendar.goal_changed',
                tr('Не удалось проверить цель месяца. Обновите программу.'),
              );
            }
            if (dates.some((date, index) => date.title && date.title !== items?.[index]?.title))
              throw new RequestError(
                409,
                'calendar.title_changed',
                tr('Не удалось проверить изменённую тему. Обновите программу.'),
              );
            setRejected(false);
            setPreview({
              body: { ...body, confirmed },
              titles: (items ?? chosen).map((item) => item.title),
              recipient,
              month: targetMonth,
            });
          }}
        >
          <label>
            {tr('Кому')}
            <select
              ref={recipientField}
              name="target"
              data-autofocus
              required
              value={recipient ? target : ''}
              onChange={(event) => {
                setTarget(Number(event.currentTarget.value));
                setChosenGoal(undefined);
                setOutlines([]);
              }}
            >
              {!recipient && (
                <option value="" disabled>
                  {tr('Выберите активного ученика')}
                </option>
              )}
              {people.map((person) => (
                <option value={person.id} key={person.id}>
                  {person.name}
                </option>
              ))}
            </select>
          </label>
          <Field
            label={tr('На какой месяц')}
            name="month"
            type="month"
            required
            defaultValue={targetMonth}
            placeholder={tr('ГГГГ-ММ')}
            pattern="[0-9]{4}-(0[1-9]|1[0-2])"
            min="0002-01"
            max="9998-12"
            onChange={(event) => {
              if (/^\d{4}-(0[1-9]|1[0-2])$/.test(event.currentTarget.value)) {
                setTargetMonth(event.currentTarget.value);
                setChosenGoal(undefined);
              }
            }}
          />
          <small>
            {tr('Время студии · ')}
            {zone}
            {tr('. При смене месяца даты пересчитаются, выбранное время сохранится.')}
          </small>
          {(sources.isError || destinations.isError) && !available ? (
            <small>{tr('Проверить цели не удалось. Можно скопировать занятия без цели.')}</small>
          ) : existing ? (
            <small>{tr('Цель на этот месяц уже задана и останется прежней.')}</small>
          ) : available && origin ? (
            <>
              <label>
                <input
                  type="checkbox"
                  name="copy_goal"
                  checked={copyGoal}
                  onChange={(event) => setChosenGoal(event.currentTarget.checked ? goalKey : undefined)}
                />
                {tr('Скопировать цель месяца. Ученик увидит её сразу.')}
              </label>
              {copyGoal && (
                <Note
                  label={tr('Цель месяца для ученика')}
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
          <div className="inline between">
            <strong aria-live="polite">
              {tr('Выбрано · ')}
              {chosen.length}
              {tr(' из ')}
              {lessons.length}
            </strong>
            <label>
              <input
                type="checkbox"
                checked={all}
                onChange={() => setSelected(all ? [] : lessons.map((item) => item.id))}
              />
              {all ? tr('Снять выделение') : tr('Выбрать все')}
            </label>
          </div>
          {lessons.map((item) => (
            <CopySlot
              key={item.id}
              lesson={item}
              zone={zone}
              month={targetMonth}
              recipient={target}
              selected={selected.includes(item.id)}
              onToggle={() => setSelected(toggle(selected, item.id))}
            >
              <CopyOutline
                key={target}
                lesson={item}
                included={outlines.includes(item.id)}
                draft={edits[target + '/' + item.id]}
                onToggle={() => setOutlines(toggle(outlines, item.id))}
                onEdit={(draft) => {
                  setEdits({ ...edits, [target + '/' + item.id]: draft });
                  if (draft && !outlines.includes(item.id)) setOutlines([...outlines, item.id]);
                  setPreview(undefined);
                }}
              />
            </CopySlot>
          ))}
          <label>
            <input
              name="outline"
              type="checkbox"
              checked={!!chosen.length && chosen.every((item) => outlines.includes(item.id))}
              disabled={!chosen.length}
              onChange={(event) =>
                setOutlines(event.target.checked ? chosen.map((item) => item.id) : [])
              }
            />{' '}
            {tr('Скопировать планы уроков')}
          </label>
          <small>
            {tr(
              'Копируются темы и длительность. Планы видны только вам. Упражнения, ответы, заметки и ссылки на встречи останутся в исходных занятиях.',
            )}
          </small>
        </Form>
      </fieldset>
      {preview && (
        <Form
          label={tr('Скопировать')}
          replayAfterRefresh
          commandScope={preview.body.confirmed}
          previewError={stale && tr('Программа изменилась. Проверьте копию ещё раз.')}
          actions={
            <button type="button" className="quiet" onClick={() => recipientField.current?.focus()}>
              {tr('Вернуться к изменениям')}
            </button>
          }
          run={async (_, key) => {
            setCopying(true);
            try {
              await api.POST('/api/v2/program-copies', { headers: withKey(key), body: preview.body });
              onCopied({
                name: preview.recipient.name,
                href: '#calendar/' + preview.body.student_id + '/0/' + preview.month,
                count: preview.body.dates.length,
                month: preview.month,
              });
            } catch (error) {
              if (error instanceof RequestError && error.status === 409) setRejected(true);
              throw error;
            } finally {
              setCopying(false);
            }
          }}
        >
          <h3 tabIndex={-1} ref={previewHeading}>
            {preview.recipient.name} · {preview.month}
            {tr(' · занятий ')}
            {preview.body.dates.length}
          </h3>
          <small>
            {tr('Время студии · ')}
            {zone}
          </small>
          <ol className="stack" aria-label={tr('Новые занятия')}>
            {preview.body.dates.map((date, index) => (
              <li key={date.lesson_id}>
                <strong>{preview.titles[index]?.trim() || tr('Без темы')}</strong>
                <div>
                  {dateLabel(date.start, zone)} · {date.duration}
                  {tr(' мин')}
                </div>
                {preview.recipient.timezone !== zone && (
                  <div>
                    <small>
                      {tr('У ученика · ')}
                      {dateLabel(date.start, preview.recipient.timezone)} · {preview.recipient.timezone}
                    </small>
                  </div>
                )}
                {date.include_outline && <small>{tr('С планом урока · только вам')}</small>}
                {date.outline && (
                  <details>
                    <summary>{tr('Изменённый план урока')}</summary>
                    <p className="hint">{date.outline.join('\n') || tr('План очищен')}</p>
                  </details>
                )}
              </li>
            ))}
          </ol>
          <p>{tr('Занятия будут скрыты до публикации.')}</p>
          {preview.body.copy_goal ? (
            <div className="hint stack">
              <strong>{tr('Ученик сразу увидит цель месяца')}</strong>
              <p className="phrase">{preview.body.copy_goal.text}</p>
            </div>
          ) : (
            <p>{tr('Цель месяца не копируется. Уже заданная цель сохранится.')}</p>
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
        <Copy size={17} />
        {tr(' Копировать программу')}
      </button>
      {result && !open && (
        <span className="planning-result" role="status">
          {tr('Скопировано занятий · ')}
          {result.count} · {result.month}
          {tr('. До публикации их видите только вы.')}{' '}
          <a
            href={result.href}
            onClick={(event) => {
              if (onShowMonth && result.href === location.hash && !event.ctrlKey && !event.metaKey) {
                event.preventDefault();
                onShowMonth();
              }
            }}
          >
            {tr('Открыть календарь · ')}
            {result.name}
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
