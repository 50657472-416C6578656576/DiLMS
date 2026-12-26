import { useState } from 'react';
import { api, collect, read, withKey } from '../../../shared/api/client';
import { useAccount, useRead } from '../../../shared/api/queries';
import { dateLabel } from '../../../shared/lib/time';
import { Form, Note, Field, Remote, value, number, statusName, Empty } from '../../../shared/ui';
import { Assets } from '../../../shared/ui/Assets';
import { type Assignment, type Attempt } from '../api';
import { AnswerEditor, type VoiceControl } from './AnswerEditor';
import { display } from './AnswerField';

function Review({ work, attempt }: { work: Assignment; attempt: Attempt }) {
  const params = { path: { attempt_id: attempt.id } };
  const comment = attempt.feedback.find((item) => item.kind === 'comment');
  return (
    <details>
      <summary>Проверить ответ</summary>
      <div className="stack">
        <Form
          label="Оставить комментарий"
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
        {attempt.step === 0 &&
          !work.retired &&
          attempt.id === work.attempts[0]?.id &&
          ['submitted', 'correct', 'incorrect', 'accepted'].includes(work.status) && (
            <Form
              label="Подтвердить решение"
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
        {attempt.step === 0 && (
          <Form
            label="Поставить оценку"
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
function AttemptRow({ attempt, work, allow }: { attempt: Attempt; work: Assignment; allow: boolean }) {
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
      {allow && user.role === 'teacher' && <Review work={work} attempt={attempt} />}
    </div>
  );
}
function Attempts({ work, allow }: { work: Assignment; allow: boolean }) {
  const query = useRead(['attempts', work.id], (signal) =>
    collect((cursor) =>
      read(
        api.GET('/api/v2/assignments/{assignment_id}/attempts', {
          signal,
          params: { path: { assignment_id: work.id }, query: cursor ? { cursor } : {} },
        }),
      ),
    ),
  );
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

export function Practice({
  work,
  voice,
  priority,
}: {
  work: Assignment;
  voice: VoiceControl;
  priority: number | null;
}) {
  const [history, setHistory] = useState(false);
  const teacher = useAccount().role === 'teacher';
  const params = { path: { assignment_id: work.id } };
  const step = work.adaptation?.current;
  return (
    <section className="stack">
      <div className="inline">
        <span className="badge">{statusName(work.mode)}</span>
        <strong>{statusName(work.status)}</strong>
        {work.priority && <b>★ Главное</b>}
        {work.due && <span>До {work.due}</span>}
      </div>
      <Assets items={work.assets} />
      {teacher && work.mode === 'classwork' && work.draft && (
        <p className="answer">Текущий ответ · {display(work.draft, work)}</p>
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
            version={work.version}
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
            <Field name="due" label="Срок" type="date" defaultValue={work.due ?? ''} />
            <label>
              <input type="checkbox" name="priority" defaultChecked={work.priority} /> Главное задание
              урока
            </label>
          </Form>
        </details>
      )}
      {work.attempts.map((item) => (
        <AttemptRow key={item.id} attempt={item} work={work} allow />
      ))}
      <button className="link" onClick={() => setHistory(!history)} aria-expanded={history}>
        {history ? 'Скрыть историю' : 'История работы'}
      </button>
      {history && <History work={work} />}
    </section>
  );
}
