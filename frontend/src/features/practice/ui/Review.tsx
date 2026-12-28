import { useState } from 'react';
import { api, collect, read, withKey, RequestError } from '../../../shared/api/client';
import { useAccount, useRead } from '../../../shared/api/queries';
import { dateLabel, today } from '../../../shared/lib/time';
import { Form, Note, Field, Remote, value, number, statusName, Empty } from '../../../shared/ui';
import { Assets } from '../../../shared/ui/Assets';
import { editable, type Assignment, type Attempt } from '../api';
import { AnswerEditor, type VoiceControl } from './AnswerEditor';
import { display } from './AnswerField';
import { HomeworkOptions } from './HomeworkOptions';

type Part = 'comment' | 'decision' | 'grade';
type Draft = { attempt: Attempt; parts: Set<Part> };
type Tracking = { decisionPending?: boolean; onDirty?: (part: Part, dirty: boolean) => void };

function Review({
  work,
  attempt,
  expanded,
  decisionPending,
  onDirty,
}: { work: Assignment; attempt: Attempt; expanded: boolean } & Tracking) {
  const canDecide =
    attempt.step === 0 &&
    !work.retired &&
    attempt.id === work.attempts[0]?.id &&
    ['submitted', 'correct', 'incorrect', 'accepted'].includes(work.status);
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
          <Form
            label="Подтвердить решение"
            disabled={!canDecide}
            onDirtyChange={(dirty) => onDirty?.('decision', dirty)}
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
              <select name="decision">
                <option value="accepted">Принять</option>
                <option value="returned">Вернуть на доработку</option>
              </select>
            </label>
            <Note name="body" label="Пояснение" />
          </Form>
        )}
        <Form
          label="Оставить комментарий"
          secondary
          onDirtyChange={(dirty) => onDirty?.('comment', dirty)}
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
          <Note name="comment" label="Комментарий к попытке" defaultValue={comment?.body} />
        </Form>
        {attempt.step === 0 && (
          <Form
            label="Поставить оценку"
            onDirtyChange={(dirty) => onDirty?.('grade', dirty)}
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
            <small>Баллы можно поставить отдельно. Они не меняют статус работы.</small>
            <Field
              name="score"
              label="Баллы из 100"
              type="number"
              min={0}
              max={100}
              defaultValue={attempt.grade?.score ?? ''}
            />
            <label>
              <input type="checkbox" name="test" defaultChecked={attempt.grade?.is_test} /> Контрольная
              работа
            </label>
          </Form>
        )}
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
      <p className="answer">{answer}</p>
      <Assets items={attempt.assets} />
      {attempt.feedback.map((item) => (
        <p key={item.id}>
          <b>{item.kind === 'comment' ? 'Комментарий' : statusName(item.kind)}</b> {item.body}
        </p>
      ))}
      {attempt.step === 0 && attempt.grade && (
        <p>
          {attempt.grade.is_test ? 'Контрольная · ' : ''}
          {attempt.grade.score ?? '—'} / 100
        </p>
      )}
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
            <Attempts work={old} allow={old.block_revision_id === work.block_revision_id} />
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
          decisionPending={!!parts?.has('decision')}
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
  const [history, setHistory] = useState(false);
  const { role, timezone } = useAccount();
  const teacher = role === 'teacher';
  const params = { path: { assignment_id: work.id } };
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
      {teacher && work.mode === 'homework' && (
        <details>
          <summary>Срок и приоритет</summary>
          <Form
            showOnEdit
            version={[work.version, priority].join('/')}
            run={(form) =>
              api.PATCH('/api/v2/assignments/{assignment_id}', {
                params,
                body: {
                  expected_version: work.version,
                  due: value(form, 'due') || null,
                  priority: form.has('priority'),
                  previous_priority: priority,
                },
              })
            }
          >
            <HomeworkOptions work={work} priority={priority} />
          </Form>
        </details>
      )}
      {!resubmitting && attempts}
      <button className="link" onClick={() => setHistory(!history)} aria-expanded={history}>
        {history ? 'Скрыть историю' : 'История работы'}
      </button>
      {history && <History work={work} />}
    </section>
  );
}
