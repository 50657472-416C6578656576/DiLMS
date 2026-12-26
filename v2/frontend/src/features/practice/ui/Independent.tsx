import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, read, withKey, RequestError, type Read } from '../../../shared/api/client';
import { useRead, useRefresh, useScope } from '../../../shared/api/queries';
import { canLeave } from '../../../shared/lib/navigation';
import { Assets } from '../../../shared/ui/Assets';
import { Empty, Form, Remote } from '../../../shared/ui';
import { empty, type Assignment } from '../api';
import { AnswerField } from './AnswerField';

type Pool = Read<'/api/v2/students/{student_id}/independent'>;
function Exercise({ work }: { work: Assignment }) {
  const [answer, setAnswer] = useState(() => empty(work));
  const [result, setResult] = useState<boolean>();
  const [key, setKey] = useState(() => crypto.randomUUID());
  const refresh = useRefresh();
  if (!answer) return null;
  return (
    <Form
      label="Проверить себя"
      version={work.version}
      refresh={false}
      disabled={result !== undefined || (answer.type === 'choice' && !answer.value)}
      run={async () => {
        try {
          const data = await read(
            api.POST('/api/v2/independent/attempts', {
              body: { assignment_id: work.id, expected_version: work.version, answer },
              headers: withKey(key),
            }),
          );
          setResult(data.correct);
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
      {work.skill && <small>{work.skill}</small>}
      <p className="phrase">{work.prompt}</p>
      <Assets items={work.assets} />
      <AnswerField
        question={work}
        answer={answer}
        edit={(value) => {
          setKey(crypto.randomUUID());
          setAnswer(value);
          setResult(undefined);
        }}
      />
      {result !== undefined && <p role="status">{result ? 'Верно' : 'Попробуйте ещё'}</p>}
    </Form>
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
          <div>
            <h3>Итоги повторения</h3>
            <p>
              Верно · {data.history.correct} из {data.history.total}. С подсказкой ·{' '}
              {data.history.assisted}.
            </p>
          </div>
          {data.items.length ? (
            data.items.map((work) => <Exercise key={work.id + '/' + work.version} work={work} />)
          ) : (
            <Empty>Нет пройденных упражнений.</Empty>
          )}
        </div>
      )}
    </Remote>
  );
}
