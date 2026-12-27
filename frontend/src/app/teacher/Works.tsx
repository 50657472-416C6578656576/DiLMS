import { useState } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { listStudents } from '../../features/identity';
import { useWork } from '../../features/practice';
import { useRead } from '../../shared/api/queries';
import { go } from '../../shared/lib/navigation';
import { Empty, Remote } from '../../shared/ui';
import { ReviewRows, WorkRow } from './ReviewRows';
import { useReviewQueue } from './queue';

function History({ id, homework }: { id: number; homework: boolean }) {
  const query = useWork(id);
  return (
    <Remote query={query}>
      {(items) => {
        const rows = homework ? items.filter((item) => item.mode === 'homework') : items;
        return rows.length ? (
          rows.map((item) => <WorkRow key={item.id} item={item} />)
        ) : (
          <Empty>В этой подборке пока нет работ.</Empty>
        );
      }}
    </Remote>
  );
}

const filters = { pending: 'На проверке', homework: 'На дом', all: 'Все' } as const;

type QueuePosition = { initialPages?: string[]; remember?: (pages: string[]) => void };

function ReviewQueue({
  id,
  filter,
  initialPages,
  remember,
}: { id: number; filter: string } & QueuePosition) {
  const [pages, update] = useState<string[]>(initialPages ?? []);
  function setPages(next: string[]) {
    update(next);
    remember?.(next);
  }
  const queue = useReviewQueue(id, pages.at(-1));
  const count = queue.isSuccess ? ' · ' + queue.data.total : '';
  const selected = id && (filter === 'homework' || filter === 'all') ? filter : 'pending';
  return (
    <section className="paper stack" aria-label={id ? 'Работы ученика' : 'Общая очередь'}>
      {id ? (
        <div className="segments">
          {(['pending', 'homework', 'all'] as const).map((key) => (
            <button
              key={key}
              className={selected === key ? 'selected' : ''}
              aria-pressed={selected === key}
              onClick={() => go('works/' + id + '/' + key)}
            >
              {filters[key]}
              {key === 'pending' && count}
            </button>
          ))}
        </div>
      ) : (
        <h2>На проверку{count}</h2>
      )}
      {selected === 'pending' ? (
        <>
          {!!pages.length && (
            <div className="inline">
              <button className="quiet" onClick={() => setPages(pages.slice(0, -1))}>
                <ArrowLeft size={16} /> Назад
              </button>
            </div>
          )}
          <Remote query={queue}>
            {({ items, next_cursor, total }) => (
              <>
                {!items.length && total > 0 ? (
                  <button className="quiet" onClick={() => setPages([])}>
                    Вернуться к началу очереди
                  </button>
                ) : (
                  <ReviewRows items={items} />
                )}
                {next_cursor && (
                  <button className="quiet" onClick={() => setPages([...pages, next_cursor])}>
                    Следующие работы <ArrowRight size={16} />
                  </button>
                )}
              </>
            )}
          </Remote>
        </>
      ) : (
        <History id={id} homework={selected === 'homework'} />
      )}
    </section>
  );
}

export default function Works({
  studentId,
  filter = '',
  ...position
}: { studentId: number; filter?: string } & QueuePosition) {
  const students = useRead(['students', false], (signal) => listStudents(signal));
  return (
    <main className="stack">
      <div className="inline between">
        <h1>Проверка</h1>
        <Remote query={students}>
          {(items) => (
            <label className="review-filter">
              Ученик
              <select
                value={studentId}
                onChange={(event) => {
                  const id = event.currentTarget.value;
                  go(id === '0' ? 'works' : 'works/' + id);
                }}
              >
                <option value="0">Все ученики</option>
                {!!studentId && !items.some((person) => person.id === studentId) && (
                  <option disabled value={studentId}>
                    Ученик недоступен
                  </option>
                )}
                {items.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </Remote>
      </div>
      {studentId ? (
        students.isSuccess &&
        (students.data.some((person) => person.id === studentId) ? (
          <ReviewQueue {...position} id={studentId} filter={filter} key={studentId} />
        ) : (
          <Empty>
            Ученик недоступен. <a href="#works">Вернуться к общей очереди</a>
          </Empty>
        ))
      ) : (
        <ReviewQueue {...position} id={0} filter="" key={0} />
      )}
    </main>
  );
}
