import { useRef, useState, type ComponentProps } from 'react';
import { api, collect, read, withKey, RequestError } from '../../../shared/api/client';
import { useAccount, useRead } from '../../../shared/api/queries';
import { dateLabel, today } from '../../../shared/lib/time';
import { Form, Note, Field, Remote, value, number, statusName, Empty } from '../../../shared/ui';
import { Assets } from '../../../shared/ui/Assets';
import { editable, type Assignment, type Attempt } from '../api';
import { AnswerEditor, type VoiceControl } from './AnswerEditor';
import { display } from './AnswerField';
import { HomeworkSettings } from './HomeworkOptions';

type Part = 'comment' | 'decision' | 'grade';
type Draft = { attempt: Attempt; parts: Set<Part> };
type Tracking = { onDirty?: (part: Part, dirty: boolean) => void };

function gradeLabel(grade: Attempt['grade']) {
  return (
    (grade?.is_test ? 'Контрольная · ' : '') +
    (grade?.score == null ? 'Без оценки' : grade.score + ' / 100')
  );
}

function ReviewForm({
  part,
  onDirty,
  readOnlyMessage,
  ...props
}: ComponentProps<typeof Form> & {
  part: Part;
  onDirty: Tracking['onDirty'];
  readOnlyMessage?: string | undefined;
}) {
  const [reset, setReset] = useState(0);
  const [dirty, setDirty] = useState(false);
  function change(next: boolean) {
    setDirty(next);
    onDirty?.(part, next);
  }
  if (readOnlyMessage && !dirty) return <small>{readOnlyMessage}</small>;
  return (
    <Form
      {...props}
      key={reset}
      disabled={!!readOnlyMessage || !!props.disabled || (part !== 'decision' && !dirty)}
      onDirtyChange={change}
      actions={
        dirty && (
          <button
            type="button"
            className="quiet"
            onClick={() => {
              change(false);
              setReset((n) => n + 1);
            }}
          >
            {
              {
                comment: 'Отменить правку комментария',
                decision: 'Сбросить решение',
                grade: 'Отменить правку оценки',
              }[part]
            }
          </button>
        )
      }
    />
  );
}

export function AttemptGrade({
  attempt,
  onDirty,
  readOnly = false,
}: {
  readOnly?: boolean;
  attempt: Pick<Attempt, 'id' | 'grade'>;
  onDirty?: Tracking['onDirty'];
}) {
  const params = { path: { attempt_id: attempt.id } };
  return (
    <ReviewForm
      part="grade"
      readOnlyMessage={readOnly ? 'Ответ из предыдущей редакции. Доступен только просмотр.' : undefined}
      label={attempt.grade?.score != null ? 'Сохранить оценку' : 'Поставить оценку'}
      onDirty={onDirty}
      compare={<p>Сейчас сохранено · {gradeLabel(attempt.grade)}</p>}
      secondary
      version={attempt.grade?.version ?? null}
      run={(form) =>
        api.PUT('/api/v2/attempts/{attempt_id}/grade', {
          params,
          body: {
            expected_version: attempt.grade?.version ?? null,
            is_test: form.has('test'),
            score: value(form, 'score') ? number(form, 'score') : null,
          },
        })
      }
    >
      {readOnly ? (
        <small role="status">
          Ответ из предыдущей редакции. Сохранить оценку нельзя. Введённые баллы и отметка о контрольной
          остаются здесь для сверки.
        </small>
      ) : (
        <small>
          Баллы можно поставить отдельно. Ученик увидит оценку, статус работы не изменится.
          {attempt.grade?.score != null && ' Чтобы снять оценку, очистите поле и сохраните.'}
        </small>
      )}
      <Field
        disabled={readOnly}
        name="score"
        label="Баллы из 100"
        type="number"
        inputMode="numeric"
        placeholder="Без оценки"
        step={1}
        min={0}
        max={100}
        defaultValue={attempt.grade?.score ?? ''}
      />
      <label>
        <input type="checkbox" name="test" disabled={readOnly} defaultChecked={attempt.grade?.is_test} />{' '}
        Контрольная работа
      </label>
    </ReviewForm>
  );
}

function CopyExplanation() {
  const [message, setMessage] = useState('');
  async function copy(form: HTMLFormElement | null) {
    const field = form?.elements.namedItem('body');
    if (!(field instanceof HTMLTextAreaElement) || !field.value) return;
    try {
      await navigator.clipboard.writeText(field.value);
      setMessage('Пояснение скопировано');
    } catch {
      field.focus();
      field.select();
      setMessage('Текст выделен. Скопируйте его через меню устройства.');
    }
  }
  return (
    <div className="inline">
      <button type="button" className="quiet" onClick={(event) => void copy(event.currentTarget.form)}>
        Скопировать пояснение
      </button>
      {message && <small role="status">{message}</small>}
    </div>
  );
}

function Review({
  work,
  attempt,
  expanded,
  onDirty,
}: { work: Assignment; attempt: Attempt; expanded: boolean } & Tracking) {
  const [decisionPending, setDecisionPending] = useState(false);
  const canDecide =
    attempt.step === 0 &&
    !work.retired &&
    attempt.id === work.attempts[0]?.id &&
    ['submitted', 'correct', 'incorrect', 'accepted'].includes(work.status);
  const [hasExplanation, setHasExplanation] = useState(false);
  const params = { path: { attempt_id: attempt.id } };
  const comment = attempt.feedback.find((item) => item.kind === 'comment');
  return (
    <details open={expanded}>
      <summary>Проверить ответ</summary>
      <div className="stack">
        {decisionPending && !canDecide && (
          <p role="status">
            Ответ изменился. Текст пояснения сохранён в этой вкладке. Решение можно отправить только для
            последней сдачи.
          </p>
        )}
        {(canDecide || decisionPending) && (
          <ReviewForm
            part="decision"
            label="Подтвердить решение"
            disabled={!canDecide}
            onDirty={(part, dirty) => {
              setDecisionPending(dirty);
              if (!dirty) setHasExplanation(false);
              onDirty?.(part, dirty);
            }}
            compare={
              canDecide && (
                <p>Статус работы · {statusName(work.status)}. Сверьте ответ перед отправкой.</p>
              )
            }
            version={work.version}
            run={(form, key) =>
              api.POST('/api/v2/attempts/{attempt_id}/feedback', {
                params,
                headers: withKey(key),
                body: {
                  kind: form.get('decision') === 'accepted' ? 'accepted' : 'returned',
                  body: value(form, 'body'),
                  expected_version: work.version,
                },
              })
            }
          >
            <label>
              Решение
              <select name="decision" disabled={!canDecide}>
                <option value="accepted">Принять</option>
                <option value="returned">Вернуть на доработку</option>
              </select>
            </label>
            <Note
              name="body"
              label="Пояснение"
              maxLength={16000}
              readOnly={!canDecide}
              onChange={(event) => setHasExplanation(!!event.currentTarget.value)}
            />
            {!canDecide && hasExplanation && <CopyExplanation />}
          </ReviewForm>
        )}
        <ReviewForm
          part="comment"
          label="Оставить комментарий"
          secondary
          onDirty={onDirty}
          version={comment?.version ?? null}
          compare={<p>{comment?.body || 'Пусто'}</p>}
          run={(form, key) =>
            api.POST('/api/v2/attempts/{attempt_id}/feedback', {
              params,
              headers: withKey(key),
              body: {
                kind: 'comment',
                body: value(form, 'comment'),
                expected_feedback_version: comment?.version ?? null,
              },
            })
          }
        >
          <Note
            name="comment"
            label="Комментарий к попытке"
            defaultValue={comment?.body}
            maxLength={16000}
            required={!comment?.body}
          />
        </ReviewForm>
        {attempt.step === 0 && <AttemptGrade attempt={attempt} onDirty={onDirty} />}
      </div>
    </details>
  );
}
function AttemptRow({
  attempt,
  work,
  allow,
  expanded = false,
  ...tracking
}: {
  attempt: Attempt;
  work: Assignment;
  allow: boolean;
  expanded?: boolean;
} & Tracking) {
  const user = useAccount();
  const question = attempt.question ?? (attempt.step === 0 ? work : null);
  const filesOnly =
    attempt.assets.length > 0 && attempt.answer.type === 'text' && !attempt.answer.value.trim();
  const answer = question
    ? display(attempt.answer, question)
    : attempt.answer.type === 'text'
      ? attempt.answer.value || 'Пустой ответ'
      : 'Варианты ответа недоступны.';
  return (
    <div className="stack attempt">
      {attempt.step > 0 && (
        <>
          <span className="eyebrow">Закрепление · Шаг {attempt.step}</span>
          <p>{question?.prompt ?? 'Текст шага недоступен.'}</p>
          {question && question.options.length > 0 && (
            <ol aria-label="Варианты шага">
              {question.options.map((option) => (
                <li key={option.id}>{option.text}</li>
              ))}
            </ol>
          )}
        </>
      )}
      <strong>
        Попытка {attempt.number} ·{' '}
        {attempt.correct === null ? 'Ручная проверка' : attempt.correct ? 'Верно' : 'Есть ошибка'}
      </strong>
      <small>
        {dateLabel(attempt.submitted_at, user.timezone)} ·{' '}
        {attempt.assisted ? 'С подсказкой' : 'Самостоятельно'}
      </small>
      <p className="answer" dir="auto">
        {filesOnly ? 'Ответ во вложениях' : answer}
      </p>
      <Assets items={attempt.assets} />
      {attempt.feedback
        .filter((item) => item.kind !== 'comment' || item.body.trim())
        .map((item) => (
          <p key={item.id}>
            <b>{item.kind === 'comment' ? 'Комментарий' : statusName(item.kind)}</b> {item.body}
          </p>
        ))}
      {attempt.step === 0 && attempt.grade && <p>{gradeLabel(attempt.grade)}</p>}
      {allow && user.role === 'teacher' && (
        <Review work={work} attempt={attempt} expanded={expanded} {...tracking} />
      )}
    </div>
  );
}
function useAttempts(work: Assignment, enabled: boolean) {
  return useRead(
    ['attempts', work.id],
    (signal) =>
      collect((cursor) =>
        read(
          api.GET('/api/v2/assignments/{assignment_id}/attempts', {
            signal,
            params: { path: { assignment_id: work.id }, query: cursor ? { cursor } : {} },
          }),
        ),
      ),
    undefined,
    enabled,
  );
}
function Attempts({ work, allow }: { work: Assignment; allow: boolean }) {
  const query = useAttempts(work, true);
  return (
    <Remote query={query}>
      {(items) =>
        items.length ? (
          items.map((item) => <AttemptRow attempt={item} work={work} key={item.id} allow={allow} />)
        ) : (
          <Empty>Нет попыток</Empty>
        )
      }
    </Remote>
  );
}
function History({ work }: { work: Assignment }) {
  const history = useRead(['history', work.id], (signal) =>
    collect((cursor) =>
      read(
        api.GET('/api/v2/assignments/{assignment_id}/history', {
          signal,
          params: { path: { assignment_id: work.id }, query: cursor ? { cursor } : {} },
        }),
      ),
    ),
  );
  return (
    <Remote query={history}>
      {(items) =>
        items.map((old) => (
          <section className="stack" key={old.id}>
            <h3>
              {statusName(old.mode)} · Редакция {old.block_revision_id}
            </h3>
            <p>{old.prompt}</p>
            <Attempts
              work={old.id === work.id ? work : old}
              allow={old.block_revision_id === work.block_revision_id}
            />
          </section>
        ))
      }
    </Remote>
  );
}

// A fresh room projection contains only the newest answer. Keep an older form mounted
// while a teacher is writing so a resubmission cannot move feedback to a different attempt.
function CurrentAttempts({ work, focused }: { work: Assignment; focused: boolean }) {
  const [drafts, setDrafts] = useState<Map<number, Draft>>(new Map());
  function track(attempt: Attempt, part: Part, dirty: boolean) {
    setDrafts((previous) => {
      const next = new Map(previous);
      const parts = new Set(previous.get(attempt.id)?.parts);
      if (dirty) parts.add(part);
      else parts.delete(part);
      if (parts.size) next.set(attempt.id, { attempt, parts });
      else next.delete(attempt.id);
      return next;
    });
  }
  const previous = [...drafts.values()].filter(
    ({ attempt }) => !work.attempts.some((row) => row.id === attempt.id),
  );
  const history = useAttempts(work, previous.length > 0);
  // A second edit of the retained comment/grade needs the new version after a save.
  const closed = history.error instanceof RequestError && history.error.denied;
  const retained = closed
    ? []
    : previous.map(({ attempt }) => history.data?.find((row) => row.id === attempt.id) ?? attempt);
  const attempts = [...work.attempts, ...retained];
  return attempts.map((item) => {
    const parts = drafts.get(item.id)?.parts;
    const current = item.id === work.attempts[0]?.id;
    return (
      <div key={item.id} className="stack">
        {!current && parts && (
          <p role="status">
            Ученик прислал новый ответ. Ниже остался ваш черновик к попытке {item.number}.
          </p>
        )}
        <AttemptRow
          attempt={item}
          work={work}
          allow
          expanded={focused || !current}
          onDirty={(part, dirty) => track(item, part, dirty)}
        />
      </div>
    );
  });
}

export function Practice({
  work,
  voice,
  priority,
  focused = false,
}: {
  work: Assignment;
  voice: VoiceControl;
  priority: number | null;
  focused?: boolean;
}) {
  const [history, setHistory] = useState<'open' | 'collapsed' | 'closed'>('closed');
  const historyPanel = useRef<HTMLDivElement>(null);
  function toggleHistory() {
    if (history !== 'open') setHistory('open');
    else
      setHistory(
        historyPanel.current?.querySelector('[data-dirty], [data-pending]') ? 'collapsed' : 'closed',
      );
  }
  const { role, timezone } = useAccount();
  const teacher = role === 'teacher';
  const resubmitting = !teacher && editable(work.status) && !!work.attempts[0]?.feedback.length;
  const attempts = <CurrentAttempts work={work} focused={focused} />;
  // The step editor protects unsent input if the main answer is returned mid-edit.
  const step = work.adaptation?.current;
  return (
    <section className="stack">
      <div className="inline">
        <span className="badge">{statusName(work.mode)}</span>
        <strong>{statusName(work.status)}</strong>
        {work.priority && <b>★ Главное</b>}
        {work.skill && <small>{work.skill}</small>}
        {work.due && (
          <time dateTime={work.due}>
            {work.due === today(timezone)
              ? 'Срок сегодня'
              : 'До ' +
                new Date(work.due).toLocaleDateString('ru-RU', {
                  day: 'numeric',
                  month: 'long',
                  year: 'numeric',
                  timeZone: 'UTC',
                })}
          </time>
        )}
      </div>
      <Assets items={work.assets} />
      {teacher && work.mode === 'classwork' && work.draft && (
        <p className="answer">Текущий ответ · {display(work.draft, work)}</p>
      )}
      {resubmitting && (
        <>
          <h3>Отзыв преподавателя</h3>
          {attempts}
        </>
      )}
      {!teacher && <AnswerEditor key={work.id} work={work} voice={voice} />}
      {work.hint && <div className="hint">{work.hint}</div>}
      {work.adaptation?.explanation && <p className="hint">{work.adaptation.explanation}</p>}
      {!teacher && step && (
        <AnswerEditor key={work.id + '-' + step.step} work={work} voice={voice} step={step.step} />
      )}
      {teacher && work.mode === 'homework' && <HomeworkSettings work={work} priority={priority} />}
      {!resubmitting && attempts}
      <button className="link" onClick={toggleHistory} aria-expanded={history === 'open'}>
        {history === 'open' ? 'Скрыть историю' : 'История работы'}
      </button>
      {history !== 'closed' && (
        <div ref={historyPanel} hidden={history !== 'open'}>
          <History work={work} />
        </div>
      )}
    </section>
  );
}
