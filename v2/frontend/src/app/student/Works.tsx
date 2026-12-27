import { useLessons } from '../../features/planning';
import { Independent, useWork } from '../../features/practice';
import { useAccount } from '../../shared/api/queries';
import { go } from '../../shared/lib/navigation';
import { Empty, Remote } from '../../shared/ui';
import { LearningLinks, ShortSession, WorkList } from './WorkList';
import { activeWorks, isActiveWork } from './work';

const routes = { active: 'works', done: 'works/done', all: 'works/all', repeat: 'practice' };
type Filter = keyof typeof routes;

function List({ id, practice, initial }: { id: number; practice: boolean; initial: string }) {
  const work = useWork(id);
  const lessons = useLessons(0, useAccount().timezone);
  const homeOnly = initial === 'homework';
  const filter: Filter = practice
    ? 'repeat'
    : homeOnly || initial === 'all'
      ? 'all'
      : initial === 'done'
        ? 'done'
        : 'active';
  return (
    <Remote query={work}>
      {(items) => {
        const available = items.filter((item) => !item.retired && item.lesson_id !== null);
        const active = activeWorks(available);
        const done = available.filter((item) => item.mode === 'homework' && !isActiveWork(item));
        const rows = {
          active,
          done,
          all: homeOnly ? available.filter((item) => item.mode === 'homework') : available,
          repeat: [],
        }[filter];
        const tabs = {
          active: 'В работе · ' + active.length,
          done: 'Сдано · ' + done.length,
          all: 'Все',
          repeat: 'Повторить',
        };
        return (
          <section className="paper stack">
            <div className="inline between">
              <div className="segments pupil-filters" role="group" aria-label="Подборка работ">
                {(Object.keys(tabs) as Filter[]).map((key) => (
                  <button
                    key={key}
                    className={filter === key ? 'selected' : ''}
                    aria-pressed={filter === key}
                    onClick={() => {
                      if (filter !== key) go(routes[key]);
                    }}
                  >
                    {tabs[key]}
                  </button>
                ))}
              </div>
              <ShortSession id={id} active={active} />
            </div>
            {filter === 'all' && (
              <label>
                <input
                  type="checkbox"
                  checked={homeOnly}
                  onChange={(event) => {
                    go(event.target.checked ? 'works/homework' : routes.all);
                  }}
                />
                Только домашние задания
              </label>
            )}
            {filter === 'repeat' ? (
              <>
                <h2>Самостоятельная практика</h2>
                <Independent id={id} />
              </>
            ) : rows.length ? (
              <WorkList
                items={rows}
                titles={
                  new Map(
                    lessons.isSuccess ? lessons.data.map((lesson) => [lesson.id, lesson.title]) : [],
                  )
                }
                nextId={active[0]?.id}
              />
            ) : (
              <Empty>
                {filter === 'active'
                  ? 'Сейчас нет заданий, которые нужно сдать.'
                  : filter === 'done'
                    ? 'Здесь появятся сданные задания и отзывы преподавателя.'
                    : 'Новые упражнения появятся после назначения преподавателем.'}
              </Empty>
            )}
          </section>
        );
      }}
    </Remote>
  );
}

export default function Works({
  studentId,
  practice = false,
  initial = '',
}: {
  studentId: number;
  practice?: boolean;
  initial?: string;
}) {
  return (
    <main className="stack">
      <div className="inline between">
        <h1>Мои работы</h1>
        <LearningLinks />
      </div>
      {studentId ? (
        <List id={studentId} practice={practice} initial={initial} />
      ) : (
        <Empty>Профиль ученика недоступен.</Empty>
      )}
    </main>
  );
}
