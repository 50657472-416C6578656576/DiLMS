import { useState } from 'react';
import { listStudents } from '../features/identity';
import { Independent, useWork, type Assignment } from '../features/practice';
import { useAccount, useRead } from '../shared/api/queries';
import { go } from '../shared/lib/navigation';
import { Remote, statusName, Empty } from '../shared/ui';

export const workLink = (item: Assignment) => '#lesson/' + item.lesson_id + '/' + item.block_id;
export function WorkRow({ item }: { item: Assignment }) {
  return (
    <div className="row">
      <div>
        <small>
          {item.priority ? '★ ' : ''}
          {statusName(item.mode)} · {statusName(item.status)}
        </small>
        <h3>{item.prompt}</h3>
        {item.due && <small>До {item.due}</small>}
      </div>
      {item.lesson_id && (
        <a className="button quiet" href={workLink(item)}>
          Открыть
        </a>
      )}
    </div>
  );
}
function ByStudent({ id }: { id: number }) {
  const teacher = useAccount().role === 'teacher';
  const query = useWork(id);
  const [filter, setFilter] = useState(teacher ? 'submitted' : 'homework');
  return (
    <section className="paper stack">
      <div className="segments">
        {teacher && (
          <button
            className={filter === 'submitted' ? 'selected' : ''}
            onClick={() => setFilter('submitted')}
          >
            На проверке
          </button>
        )}
        <button
          className={filter === 'homework' ? 'selected' : ''}
          onClick={() => setFilter('homework')}
        >
          На дом
        </button>
        <button className={filter === 'all' ? 'selected' : ''} onClick={() => setFilter('all')}>
          Все
        </button>
        {!teacher && (
          <button className={filter === 'repeat' ? 'selected' : ''} onClick={() => setFilter('repeat')}>
            Повторить
          </button>
        )}
      </div>
      {filter === 'repeat' ? (
        <Independent id={id} />
      ) : (
        <Remote query={query}>
          {(items) => {
            const rows = items.filter(
              (work) => filter === 'all' || filter === work.mode || filter === work.status,
            );
            return rows.length ? (
              rows.map((item) => <WorkRow key={item.id} item={item} />)
            ) : (
              <Empty>В этой подборке пока нет работ.</Empty>
            );
          }}
        </Remote>
      )}
    </section>
  );
}

export default function Works({ studentId }: { studentId: number }) {
  const teacher = useAccount().role === 'teacher';
  const students = useRead(['students', false], (signal) =>
    teacher ? listStudents(signal) : Promise.resolve([]),
  );
  return (
    <main className="stack">
      <h1>{teacher ? 'Проверка' : 'Мои работы'}</h1>
      <Remote query={students}>
        {(items) => {
          const id = studentId || items[0]?.id;
          if (!id) return <Empty>Добавьте ученика, чтобы увидеть работы.</Empty>;
          return (
            <>
              {teacher && (
                <label>
                  Ученик
                  <select value={id} onChange={(event) => go('works/' + event.target.value)}>
                    {items.map((person) => (
                      <option key={person.id} value={person.id}>
                        {person.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <ByStudent id={id} key={id} />
            </>
          );
        }}
      </Remote>
    </main>
  );
}
