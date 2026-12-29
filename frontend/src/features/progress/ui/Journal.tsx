import { tr } from '../../../shared/i18n';
import { useRef, useState, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { api, read, collect, withKey, RequestError } from '../../../shared/api/client';
import { availableData, useAccount, useRead } from '../../../shared/api/queries';
import { dateLabel, local } from '../../../shared/lib/time';
import { Field, Form, Note, Remote, Private, value } from '../../../shared/ui';
import { Dialog } from '../../../shared/ui/Dialog';
import { AttemptAnswer, outcome } from './Answers';
import { categories, categoryName, repeatDate, WarmupItem, type Mistake, type Teacher } from './Warmup';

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
  const category = item?.category ?? 'other';
  const [custom, setCustom] = useState(!Object.hasOwn(categories, category));
  return (
    <>
      <Note
        rows={2}
        name="correction"
        label={tr('Исправление')}
        maxLength={4000}
        placeholder="He goes to school"
        defaultValue={item?.correction}
      />
      <Field
        name="skill"
        label={tr('Навык')}
        maxLength={120}
        placeholder="Present Simple"
        defaultValue={item?.skill}
      />
      <label>
        {tr('Категория')}
        <select
          name="category"
          defaultValue={custom ? '' : category}
          onChange={(event) => setCustom(!event.currentTarget.value)}
        >
          {Object.entries(categories).map(([key, title]) => (
            <option key={key} value={key}>
              {title}
            </option>
          ))}
          <option value="">{tr('Своя категория')}</option>
        </select>
      </label>
      {custom && (
        <Field
          name="customCategory"
          label={tr('Название категории')}
          defaultValue={Object.hasOwn(categories, category) ? '' : category}
          maxLength={32}
          required
          pattern=".*\S.*"
        />
      )}
      <Note
        name="note"
        label={tr('Личная заметка')}
        rows={2}
        maxLength={4000}
        defaultValue={item?.note}
      />
      <Field name="due" label={tr('Когда повторить')} type="date" defaultValue={item?.due ?? ''} />
      <small>
        {tr('Без даты можно повторить на следующем уроке. Дата считается по времени ученика.')}
      </small>
      <label>
        <input type="checkbox" name="resolved" defaultChecked={item?.resolved} />
        {tr(' Закрепили')}
      </label>
    </>
  );
}

function changes(form: FormData) {
  return {
    skill: value(form, 'skill').trim(),
    category: value(form, 'category') || value(form, 'customCategory').trim(),
    correction: value(form, 'correction'),
    note: value(form, 'note'),
    due: value(form, 'due') || null,
    resolved: form.has('resolved'),
  };
}

function OralMistake({ id, material }: { id: number; material?: number }) {
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="quiet"
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true);
          setSaved(false);
        }}
      >
        {tr('Записать устную ошибку')}
      </button>
      {saved && <small role="status">{tr('Ошибка добавлена в журнал')}</small>}
      {open && (
        <Dialog
          title={tr('Записать устную ошибку')}
          returnFocus={trigger}
          onClose={() => setOpen(false)}
        >
          <Form
            label={tr('Добавить в журнал')}
            run={async (form, key) => {
              await api.POST('/api/v2/mistakes', {
                headers: withKey(key),
                body: {
                  ...changes(form),
                  student_id: id,
                  material_id: material ?? null,
                  manual_answer: value(form, 'manual_answer').trim(),
                },
              });
              setOpen(false);
              setSaved(true);
            }}
          >
            <small>{tr('Запись видна только вам.')}</small>
            <Note
              name="manual_answer"
              label={tr('Исходный ответ')}
              data-autofocus
              required
              rows={2}
              maxLength={4000}
              placeholder="He go to school"
            />
            <MistakeFields />
          </Form>
        </Dialog>
      )}
    </>
  );
}

function AnswerHistory({ item, assignment_id }: { item: Mistake; assignment_id: number }) {
  const { timezone } = useAccount();
  const attempts = useRead(['attempts', assignment_id], (signal) =>
    collect((cursor) =>
      read(
        api.GET('/api/v2/assignments/{assignment_id}/attempts', {
          signal,
          params: { path: { assignment_id }, query: cursor ? { cursor } : {} },
        }),
      ),
    ),
  );
  const source = useRead(['assignment', assignment_id], (signal) =>
    read(
      api.GET('/api/v2/assignments/{assignment_id}', { signal, params: { path: { assignment_id } } }),
    ),
  );
  return (
    <div className="stack">
      <Remote query={source}>
        {(work) =>
          work.id === assignment_id &&
          work.lesson_id &&
          !work.retired && (
            <a href={'#work/' + work.lesson_id + '/' + work.block_id}>{tr('К домашней работе')}</a>
          )
        }
      </Remote>
      <Remote query={attempts}>
        {(rows) =>
          rows.length ? (
            rows
              .slice()
              .reverse()
              .map((row) => (
                <section key={row.id} className="attempt">
                  <small>
                    {row.step
                      ? tr('Закрепление · Шаг ') + row.step
                      : row.id === item.attempt_id
                        ? tr('Исходная ошибка')
                        : tr('Попытка ') + row.number}{' '}
                    · {dateLabel(row.submitted_at, timezone)}
                  </small>
                  {row.question && <p>{row.question.prompt}</p>}
                  <AttemptAnswer item={row} />
                  <small>
                    {outcome(row.correct)} · {row.assisted ? tr('с подсказкой') : tr('самостоятельно')}
                  </small>
                  {row.feedback.map(
                    (note) =>
                      note.body && (
                        <p key={note.id}>
                          {tr('Комментарий · ')}
                          {note.body}
                        </p>
                      ),
                  )}
                </section>
              ))
          ) : (
            <p>{tr('Пока нет отправленных ответов.')}</p>
          )
        }
      </Remote>
    </div>
  );
}

function RecordHistory({ item }: { item: Mistake }) {
  const [open, setOpen] = useState(false);
  const { timezone } = useAccount();
  if (!item.assignment_id && !item.recent_warmups?.length) return null;
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{tr('История ответов')}</summary>
      {open && (
        <div className="stack">
          {item.assignment_id && <AnswerHistory item={item} assignment_id={item.assignment_id} />}
          {!!item.recent_warmups?.length && (
            <div className="stack">
              <strong>{tr('Последние разминки')}</strong>
              {item.recent_warmups.map((row) => (
                <a
                  key={row.lesson_id + '/' + row.block_id}
                  href={'#lesson/' + row.lesson_id + '/' + row.block_id}
                >
                  {tr('Разминка · ')}
                  {dateLabel(row.start, timezone)}
                </a>
              ))}
            </div>
          )}
        </div>
      )}
    </details>
  );
}

type ListProps = { items: Mistake[]; actions: (item: Mistake) => ReactNode };
function Suggestions({ items, room, actions }: ListProps & { room: Teacher }) {
  const [expanded, setExpanded] = useState(false);
  const pending = items.filter((item) => !item.resolved);
  const needsZone = room.lesson.status === 'planned' && pending.some((item) => item.due);
  const { student_id } = room.lesson;
  const student = useRead(
    ['student', student_id],
    (signal) =>
      read(api.GET('/api/v2/students/{student_id}', { signal, params: { path: { student_id } } })),
    undefined,
    needsZone,
  );
  const profile = availableData(student);
  const day =
    profile?.id === student_id ? local(room.lesson.start, profile.timezone).slice(0, 10) : undefined;
  return (
    <>
      {needsZone && <Remote query={student}>{() => null}</Remote>}
      {pending.length ? (
        <strong>
          {tr('К повторению · ')}
          {pending.length}
        </strong>
      ) : (
        <p>{tr('В журнале нет ошибок для повторения.')}</p>
      )}
      {pending.slice(0, expanded ? undefined : 3).map((item) => (
        <WarmupItem
          key={item.id}
          room={room}
          item={item}
          unavailable={
            item.due && !day
              ? tr('Нужно уточнить время ученика.')
              : item.due && day && item.due > day
                ? tr('Срок повторения наступит после урока.')
                : ''
          }
        >
          {actions(item)}
        </WarmupItem>
      ))}
      {pending.length > 3 && (
        <button
          type="button"
          className="quiet"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? tr('Свернуть список') : tr('Ещё ошибок · ') + (pending.length - 3)}
        </button>
      )}
    </>
  );
}

function Groups({ items, actions }: ListProps) {
  const { timezone } = useAccount();
  const groups = new Map<string, Mistake[]>();
  for (const item of items) {
    const key = item.skill.trim().toLowerCase();
    const group = groups.get(key) ?? [];
    group.push(item);
    groups.set(key, group);
  }
  return (
    <>
      {!items.length && <p>{tr('Здесь появятся ошибки в домашних работах и ваши устные записи.')}</p>}
      {Array.from(groups, ([key, rows]) => (
        <section className="stack" key={key}>
          <h3>
            {rows[0]?.skill.trim() || tr('Без навыка')} · {rows.length}
          </h3>
          {rows.map((item) => (
            <article key={item.id} className="row">
              <div>
                <small>
                  {categoryName(item.category)} ·{' '}
                  {item.assignment_id
                    ? tr('Домашняя работа')
                    : item.material_id
                      ? tr('С урока')
                      : tr('Вручную')}
                  {item.created_at && ' · ' + repeatDate(local(item.created_at, timezone).slice(0, 10))}
                </small>
                <p className="answer">
                  {item.manual_answer ||
                    (item.assignment_id ? tr('Ответ в истории') : tr('Исходный ответ недоступен'))}
                  {item.correction && ' → ' + item.correction}
                </p>
                {item.note && <p>{item.note}</p>}
                <small>
                  {item.resolved
                    ? tr('✓ Закрепили')
                    : item.due
                      ? tr('Повторить ') + repeatDate(item.due)
                      : tr('На следующем уроке')}
                </small>
                {actions(item)}
              </div>
            </article>
          ))}
        </section>
      ))}
    </>
  );
}

function Records({ items, room }: { items: Mistake[]; room?: Teacher }) {
  const [editing, setEditing] = useState<number>();
  const [status, setStatus] = useState('');
  const selected = items.find((row) => row.id === editing);
  function actions(item: Mistake) {
    return (
      <>
        <button
          type="button"
          className="link"
          aria-haspopup="dialog"
          onClick={() => {
            setEditing(item.id);
            setStatus('');
          }}
        >
          {tr('Изменить запись')}
        </button>
        <RecordHistory item={item} />
      </>
    );
  }
  return (
    <>
      {status && <small role="status">{status}</small>}
      {room ? (
        <Suggestions items={items} room={room} actions={actions} />
      ) : (
        <Groups items={items} actions={actions} />
      )}
      {selected && (
        <Dialog title={tr('Запись об ошибке')} onClose={() => setEditing(undefined)}>
          <Form
            label={tr('Сохранить запись')}
            showOnEdit
            version={selected.version}
            run={async (data) => {
              await api.PATCH('/api/v2/mistakes/{mistake_id}', {
                params: { path: { mistake_id: selected.id } },
                body: { ...changes(data), expected_version: selected.version },
              });
              setEditing(undefined);
              setStatus(
                data.has('resolved')
                  ? tr('Запись обновлена. Навык закрепили.')
                  : tr('Запись обновлена.'),
              );
            }}
          >
            {selected.manual_answer && <p className="answer">{selected.manual_answer}</p>}
            <MistakeFields item={selected} />
          </Form>
        </Dialog>
      )}
    </>
  );
}

function MistakeList({ id, room }: { id: number; room?: Teacher }) {
  const query = useRead(['mistakes', id], (signal) => mistakes(id, signal));
  return (
    <>
      <div className="inline between">
        {room ? <a href={'#progress/' + id}>{tr('Журнал ошибок')}</a> : <h2>{tr('Журнал ошибок')}</h2>}
        <button
          type="button"
          className="quiet"
          aria-label={tr('Обновить журнал ошибок')}
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          <RefreshCw size={17} />
        </button>
      </div>
      {!(query.error instanceof RequestError && query.error.denied) && (
        <OralMistake key={id} id={id} {...(room && { material: room.lesson.material_id })} />
      )}
      {room && room.lesson.status !== 'planned' && (
        <p>{tr('Добавить разминку можно в запланированный урок.')}</p>
      )}
      <Remote query={query}>
        {(items) => (
          <Records
            key={id}
            items={items.filter((item) => item.student_id === id)}
            {...(room && { room })}
          />
        )}
      </Remote>
    </>
  );
}

export function Warmups({ room }: { room: Teacher }) {
  const { lesson } = room;
  if (useAccount().role !== 'teacher' || room.role !== 'teacher') return null;
  return (
    <section
      className="stack"
      aria-label={tr('Разминка по ошибкам')}
      key={[lesson.student_id, lesson.id, lesson.material_id].join('/')}
    >
      <MistakeList id={lesson.student_id} room={room} />
    </section>
  );
}

export function Journal({ id }: { id: number }) {
  return (
    <Private>
      <MistakeList id={id} />
    </Private>
  );
}
