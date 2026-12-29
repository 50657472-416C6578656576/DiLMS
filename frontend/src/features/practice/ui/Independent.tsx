import { tr } from '../../../shared/i18n';
import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, read, message, withKey, RequestError, type Read } from '../../../shared/api/client';
import { useRead, useRefresh, useScope } from '../../../shared/api/queries';
import { canLeave, useWarnOnLeave } from '../../../shared/lib/navigation';
import { Assets } from '../../../shared/ui/Assets';
import { Form, Remote, kindName } from '../../../shared/ui';
import { empty, type Assignment } from '../api';
import { AnswerField, answerReady, display } from './AnswerField';
import './Independent.css';

type Pool = Read<'/api/v2/students/{student_id}/independent'>;
function Exercise({
  work,
  active,
  result,
  checked,
  next,
  last,
}: {
  work: Assignment;
  active: boolean;
  result: boolean | undefined;
  checked: (correct: boolean) => void;
  next: () => void;
  last: boolean;
}) {
  const [answer, setAnswer] = useState(() => empty(work));
  const [hint, setHint] = useState<string>();
  const [loadingHint, setLoadingHint] = useState(false);
  const [hintError, setHintError] = useState<string>();
  const [editing, setEditing] = useState(true);
  const fields = useRef<HTMLDivElement>(null);
  const feedback = useRef<HTMLElement>(null);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const refresh = useRefresh();
  // Reordering uses buttons and does not fire a form change event.
  useWarnOnLeave(editing && answer?.type === 'order' && answer.value.length > 0);
  useEffect(() => {
    if (!editing) {
      feedback.current?.focus();
      return;
    }
    if (result === undefined) return;
    const first = fields.current?.querySelector<HTMLElement>('input, textarea, select, button:enabled');
    first?.focus();
    if (
      first instanceof HTMLTextAreaElement ||
      (first instanceof HTMLInputElement && first.type === 'text')
    )
      first.select();
  }, [editing, result]);
  if (!answer) return null;
  const question = (
    <>
      <small>{[kindName(work.kind), work.skill].filter(Boolean).join(' · ')}</small>
      <p className="phrase">{work.prompt}</p>
      {active && <Assets items={work.assets} />}
    </>
  );
  if (!editing) {
    const advance = (
      <button type="button" className={result ? '' : 'quiet'} onClick={next}>
        {last ? tr('Показать итог') : tr('Дальше')}
      </button>
    );
    return (
      <div className="stack">
        {question}
        <div className="independent-result" data-correct={result}>
          <strong role="status" tabIndex={-1} ref={feedback}>
            {result ? tr('Верно') : tr('Есть ошибка')}
          </strong>
          <p className="answer" dir="auto">
            {display(answer, work)}
          </p>
        </div>
        <div className="inline">
          {result && advance}
          <button type="button" className={result ? 'quiet' : ''} onClick={() => setEditing(true)}>
            {result ? tr('Ответить ещё раз') : tr('Исправить ответ')}
          </button>
          {!result && advance}
        </div>
      </div>
    );
  }
  return (
    <Form
      label={tr('Проверить себя')}
      version={work.block_revision_id}
      commandScope={key}
      refresh={false}
      replayAfterRefresh
      disabled={loadingHint || !answerReady(work, answer)}
      run={async () => {
        try {
          const data = await read(
            api.POST('/api/v2/independent/attempts', {
              body: { assignment_id: work.id, expected_version: work.version, answer, assisted: !!hint },
              headers: withKey(key),
            }),
          );
          // A confirmed attempt is complete even if the next answer is identical.
          setKey(crypto.randomUUID());
          checked(data.correct);
          setEditing(false);
          // A lost response can be replayed after a refetch has already counted the attempt.
          void refresh('independent');
          void refresh('progress');
        } catch (error) {
          if (error instanceof RequestError && (error.denied || error.status === 409))
            void refresh('independent');
          throw error;
        }
      }}
    >
      {question}
      {work.hint_available &&
        (hint ? (
          <small className="hint">
            {tr('Подсказка · ')}
            {hint}
          </small>
        ) : (
          <div>
            <button
              type="button"
              className="link"
              disabled={loadingHint}
              onClick={async () => {
                setLoadingHint(true);
                setHintError(undefined);
                try {
                  const data = await read(
                    api.GET('/api/v2/independent/{assignment_id}/hint', {
                      params: {
                        path: { assignment_id: work.id },
                        query: { expected_version: work.version },
                      },
                    }),
                  );
                  setKey(crypto.randomUUID());
                  setHint(data.text);
                } catch (error) {
                  setHintError(message(error));
                  if (error instanceof RequestError && (error.denied || error.status === 409))
                    void refresh('independent');
                } finally {
                  setLoadingHint(false);
                }
              }}
            >
              {loadingHint ? tr('Загружаем подсказку…') : tr('Показать подсказку')}
            </button>
            {hintError && (
              <p role="alert" className="problem">
                {hintError}
              </p>
            )}
          </div>
        ))}
      <div className="stack" ref={fields}>
        <AnswerField
          question={work}
          answer={answer}
          edit={(value) => {
            setKey(crypto.randomUUID());
            setAnswer(value);
          }}
        />
      </div>
    </Form>
  );
}

function Round({ items }: { items: Assignment[] }) {
  const [results, setResults] = useState<Record<string, boolean>>({});
  const [repeat, setRepeat] = useState<number[]>();
  const [current, setCurrent] = useState<number | 'summary'>();
  const heading = useRef<HTMLHeadingElement>(null);
  const moveFocus = useRef(false);
  const cards = items
    .filter((work) => !repeat || repeat.includes(work.id))
    .map((work) => ({ work, key: work.id + '/' + work.block_revision_id }));
  const checked = cards.filter(({ key }) => results[key] !== undefined);
  const wrong = checked.filter(({ key }) => !results[key]);
  const correct = checked.length - wrong.length;
  const index = Math.max(
    0,
    cards.findIndex(({ work }) => work.id === current),
  );
  const pending = cards.find(({ key }) => results[key] === undefined);
  const next = cards[index + 1] ?? pending;
  const finished = current === 'summary' && !pending;
  function move(id: number | 'summary') {
    moveFocus.current = true;
    setCurrent(id);
  }
  useEffect(() => {
    if (moveFocus.current) heading.current?.focus();
    moveFocus.current = false;
  }, [current]);
  if (!cards.length)
    return <p role="status">{tr('Эти задания больше недоступны. Обновите подборку.')}</p>;
  if (finished)
    return (
      <div className="stack independent-round">
        <h2 tabIndex={-1} ref={heading}>
          {tr('Практика завершена')}
        </h2>
        <p role="status">
          {tr('Верно ')}
          {correct}
          {tr(' из ')}
          {cards.length}
        </p>
        {!!wrong.length && (
          <div className="inline">
            <button
              type="button"
              onClick={() => {
                const ids = wrong.map(({ work }) => work.id);
                setResults({});
                setRepeat(ids);
                move(ids[0] ?? 'summary');
              }}
            >
              {tr('Повторить трудные')}
            </button>
          </div>
        )}
      </div>
    );
  return (
    <div className="stack independent-round">
      <div className="inline between">
        <h2 tabIndex={-1} ref={heading}>
          {tr('Задание ')}
          {index + 1}
          {tr(' из ')}
          {cards.length}
        </h2>
        <small role="status">
          {tr('Проверено ')}
          {checked.length}
          {tr(' из ')}
          {cards.length}
          {tr(' · Верно ')}
          {correct}
        </small>
      </div>
      {cards.map(({ work, key }, position) => (
        <div hidden={index !== position} key={key}>
          <Exercise
            work={work}
            active={index === position}
            result={results[key]}
            checked={(correct) => setResults((previous) => ({ ...previous, [key]: correct }))}
            last={!next}
            next={() => move(next?.work.id ?? 'summary')}
          />
        </div>
      ))}
    </div>
  );
}

export function Independent({ id }: { id: number }) {
  const [skill, setSkill] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const client = useQueryClient();
  const scope = useScope();
  const key = ['independent', id, skill, round] as const;
  const query = useRead(key, (signal) => {
    // Keep the round on focus/reconnect. The server filters out withdrawn cards.
    const current = client.getQueryData<Pool>([...scope, ...key]);
    const selection = current?.items.map((work) => work.id);
    return read(
      api.GET('/api/v2/students/{student_id}/independent', {
        signal,
        params: {
          path: { student_id: id },
          query: {
            ...(skill === null ? {} : { skill }),
            ...(selection?.length ? { selection } : {}),
          },
        },
      }),
    );
  });
  return (
    <Remote query={query}>
      {(data) =>
        !data.items.length && !data.skills.length ? (
          <section className="stack paper">
            <h2>{tr('Нет пройденных упражнений.')}</h2>
            <p>
              {tr(
                'Здесь можно повторить задания с автоматической проверкой после того, как вы выполните их на уроке или дома.',
              )}
            </p>
            <div className="inline">
              <a className="button" href="#calendar">
                {tr('Перейти к урокам')}
              </a>
            </div>
          </section>
        ) : (
          <section className="paper stack">
            <p>
              {tr(
                'Повторите до пяти упражнений из уроков. Оценки и статус домашней работы останутся прежними.',
              )}
            </p>
            <label>
              {tr('Навык для практики')}
              <select
                value={skill === null ? '' : 'skill:' + skill}
                onChange={(event) => {
                  if (canLeave()) setSkill(event.target.value ? event.target.value.slice(6) : null);
                }}
              >
                <option value="">{tr('Все навыки')}</option>
                {data.skills.map((entry) => (
                  <option key={entry.skill} value={'skill:' + entry.skill}>
                    {entry.skill || tr('Без навыка')} · {entry.count}
                  </option>
                ))}
                {skill !== null && !data.skills.some((item) => item.skill === skill) && (
                  <option value={'skill:' + skill}>{skill || tr('Без навыка')} · 0</option>
                )}
              </select>
            </label>
            {data.items.length ? (
              <Round key={JSON.stringify(key)} items={data.items} />
            ) : (
              <p role="status">
                {tr('В этой подборке больше нет заданий. Выберите другой навык или обновите подборку.')}
              </p>
            )}
            <div className="inline between independent-footer">
              <button
                className="quiet"
                type="button"
                onClick={() => {
                  if (canLeave()) setRound(round + 1);
                }}
              >
                {tr('Обновить подборку')}
              </button>
              {data.history.total > 0 && (
                <div>
                  <h3>
                    {skill !== null
                      ? tr('За всё время по выбранному навыку')
                      : tr('За всё время по всем навыкам')}
                  </h3>
                  <p>
                    {tr('Верно · ')}
                    {data.history.correct}
                    {tr(' из ')}
                    {data.history.total}
                    {tr('. С подсказкой ·')} {data.history.assisted}.
                  </p>
                </div>
              )}
            </div>
          </section>
        )
      }
    </Remote>
  );
}
