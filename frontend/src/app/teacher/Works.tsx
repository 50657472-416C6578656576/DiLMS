import { tr } from '../../shared/i18n';
import { useState } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { listStudents } from '../../features/identity';
import { useRead } from '../../shared/api/queries';
import { go } from '../../shared/lib/navigation';
import { Empty, Remote } from '../../shared/ui';
import { ReviewRows } from './ReviewRows';
import { useReviewQueue } from './queue';

const filters = {
  pending: tr('На проверке'),
  warmup: tr('Разминка'),
  homework: tr('На дом'),
  all: tr('Все'),
} as const;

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
  const view = filter === 'warmup' || filter === 'all' || filter === 'homework' ? filter : 'pending';
  const queue = useReviewQueue(id, pages.at(-1), view);
  const count = queue.isSuccess ? ' · ' + queue.data.total : '';
  return (
    <section className="paper stack" aria-label={id ? tr('Работы ученика') : tr('Общая очередь')}>
      <div className="segments review-tabs" role="group" aria-label={tr('Подборка работ')}>
        {(['pending', 'warmup', 'homework', 'all'] as const).map((key) => (
          <button
            key={key}
            className={view === key ? 'selected' : ''}
            aria-pressed={view === key}
            onClick={() =>
              go(id ? 'works/' + id + '/' + key : key === 'pending' ? 'works' : 'works/' + key)
            }
          >
            {key === 'pending' && !id ? tr('На проверку') : filters[key]}
            {key === view && count}
          </button>
        ))}
      </div>
      {!!pages.length && (
        <div className="inline">
          <button className="quiet" onClick={() => setPages(pages.slice(0, -1))}>
            <ArrowLeft size={16} />
            {tr(' Назад')}
          </button>
        </div>
      )}
      <Remote query={queue}>
        {({ items, next_cursor, total }) => (
          <>
            {!items.length && total > 0 ? (
              <button className="quiet" onClick={() => setPages([])}>
                {tr('Вернуться к началу очереди')}
              </button>
            ) : (
              <ReviewRows
                items={items}
                showMode={view === 'homework' || view === 'all'}
                empty={
                  view === 'warmup'
                    ? tr(
                        'Пока нет упражнений для разминки. В конструкторе отметьте упражнение «Разминка».',
                      )
                    : view === 'homework'
                      ? tr('Домашних работ пока нет. Выдать работу можно со страницы урока.')
                      : view === 'all'
                        ? tr('В этой подборке пока нет работ.')
                        : undefined
                }
              />
            )}
            {next_cursor && (
              <button className="quiet" onClick={() => setPages([...pages, next_cursor])}>
                {tr('Следующие работы ')}
                <ArrowRight size={16} />
              </button>
            )}
          </>
        )}
      </Remote>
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
        <h1>{tr('Проверка')}</h1>
        <Remote query={students}>
          {(items) => (
            <label className="review-filter">
              {tr('Ученик')}
              <select
                value={studentId}
                onChange={(event) => {
                  const id = event.currentTarget.value;
                  const keep =
                    filter === 'warmup' || filter === 'all' || filter === 'homework' ? '/' + filter : '';
                  go((id === '0' ? 'works' : 'works/' + id) + keep);
                }}
              >
                <option value="0">{tr('Все ученики')}</option>
                {!!studentId && !items.some((person) => person.id === studentId) && (
                  <option disabled value={studentId}>
                    {tr('Ученик недоступен')}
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
          <ReviewQueue {...position} id={studentId} filter={filter} key={studentId + '/' + filter} />
        ) : (
          <Empty>
            {tr('Ученик недоступен. ')}
            <a href="#works">{tr('Вернуться к общей очереди')}</a>
          </Empty>
        ))
      ) : (
        <ReviewQueue {...position} id={0} filter={filter} key={filter} />
      )}
    </main>
  );
}
