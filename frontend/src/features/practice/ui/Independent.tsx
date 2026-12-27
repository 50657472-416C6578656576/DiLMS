import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, read, withKey, RequestError, type Read } from '../../../shared/api/client';
import { useRead, useRefresh, useScope } from '../../../shared/api/queries';
import { canLeave } from '../../../shared/lib/navigation';
import { Assets } from '../../../shared/ui/Assets';
import { Empty, Form, Remote } from '../../../shared/ui';
import { empty, type Assignment } from '../api';
import { AnswerField, display } from './AnswerField';

type Pool = Read<'/api/v2/students/{student_id}/independent'>;
function Exercise({
  work,
  result,
  checked,
}: {
  work: Assignment;
  result: boolean | undefined;
  checked: (correct: boolean) => void;
}) {
  const [answer, setAnswer] = useState(() => empty(work));
  const [editing, setEditing] = useState(true);
  const fields = useRef<HTMLDivElement>(null);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const refresh = useRefresh();
  useEffect(() => {
    if (result === undefined || !editing) return;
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
      {work.skill && <small>{work.skill}</small>}
      <p className="phrase">{work.prompt}</p>
      <Assets items={work.assets} />
    </>
  );
  if (!editing) {
    return (
      <div className="stack">
        {question}
        <p className="answer">{display(answer, work)}</p>
        <div className="inline">
          <strong role="status">{result ? 'Верно' : 'Есть ошибка'}</strong>
          <button type="button" className={result ? 'quiet' : ''} onClick={() => setEditing(true)}>
            {result ? 'Ответить ещё раз' : 'Исправить ответ'}
          </button>
        </div>
      </div>
    );
  }
  return (
    <Form
      label="Проверить себя"
      version={work.version}
      refresh={false}
      disabled={answer.type === 'choice' && !answer.value}
      run={async () => {
        try {
          const data = await read(
            api.POST('/api/v2/independent/attempts', {
              body: { assignment_id: work.id, expected_version: work.version, answer },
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

function Round({ data, filtered }: { data: Pool; filtered: boolean }) {
  const [results, setResults] = useState<Record<string, boolean>>({});
  const cards = data.items.map((work) => ({ work, key: work.id + '/' + work.version }));
  const checked = cards.filter(({ key }) => results[key] !== undefined);
  const correct = checked.filter(({ key }) => results[key]).length;
  return (
    <>
      {!!cards.length && (
        <div className="hint" role="status">
          <h3>Эта подборка</h3>
          <p>
            Проверено {checked.length} из {cards.length} · Верно {correct}
          </p>
          <small>Учитываем последний проверенный ответ на каждое задание.</small>
        </div>
      )}
      <div>
        <h3>{filtered ? 'За всё время по выбранному навыку' : 'За всё время по всем навыкам'}</h3>
        <p>
          Верно · {data.history.correct} из {data.history.total}. С подсказкой · {data.history.assisted}.
        </p>
      </div>
      {cards.length ? (
        cards.map(({ work, key }) => (
          <Exercise
            key={key}
            work={work}
            result={results[key]}
            checked={(correct) => setResults((previous) => ({ ...previous, [key]: correct }))}
          />
        ))
      ) : (
        <Empty>Нет пройденных упражнений.</Empty>
      )}
    </>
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
      {(data) => (
        <div className="stack">
          <div className="inline between">
            <label>
              Навык
              <select
                value={skill === null ? '' : 'skill:' + skill}
                onChange={(event) => {
                  if (canLeave()) setSkill(event.target.value ? event.target.value.slice(6) : null);
                }}
              >
                <option value="">Все навыки</option>
                {data.skills.map((entry) => (
                  <option key={entry.skill} value={'skill:' + entry.skill}>
                    {entry.skill || 'Без навыка'} · {entry.count}
                  </option>
                ))}
                {skill !== null && !data.skills.some((item) => item.skill === skill) && (
                  <option value={'skill:' + skill}>{skill || 'Без навыка'} · 0</option>
                )}
              </select>
            </label>
            <button
              className="quiet"
              type="button"
              onClick={() => {
                if (canLeave()) setRound(round + 1);
              }}
            >
              Обновить подборку
            </button>
          </div>
          <Round key={JSON.stringify(key)} data={data} filtered={skill !== null} />
        </div>
      )}
    </Remote>
  );
}
