import { tr } from '../../shared/i18n';
import { useState } from 'react';
import { ArrowLeft, BookMarked } from 'lucide-react';
import { useLessons } from '../../features/planning';
import { Independent, useWork } from '../../features/practice';
import { useAccount } from '../../shared/api/queries';
import { go } from '../../shared/lib/navigation';
import { Empty, Remote } from '../../shared/ui';
import { LearningLinks, ShortSession, WorkList } from './WorkList';
import { activeWorks, isActiveWork } from './work';
import './Works.css';

const routes = { active: 'works', done: 'works/done', all: 'works/all' };
type Filter = keyof typeof routes;

function List({ id, initial }: { id: number; initial: string }) {
  const work = useWork(id);
  const lessons = useLessons(0, useAccount().timezone);
  const homeOnly = initial === 'homework';
  const [requestedActive, setRequestedActive] = useState(false);
  return (
    <Remote query={work}>
      {(items) => {
        const available = items.filter((item) => !item.retired && item.lesson_id !== null);
        const active = activeWorks(available);
        const done = available.filter((item) => item.mode === 'homework' && !isActiveWork(item));
        const showDone = !requestedActive && !active.length && done.length > 0;
        const filter: Filter =
          homeOnly || initial === 'all' ? 'all' : initial === 'done' || showDone ? 'done' : 'active';
        const rows = {
          active,
          done,
          all: homeOnly ? available.filter((item) => item.mode === 'homework') : available,
        }[filter];
        const tabs = {
          active: tr('В работе · ') + active.length,
          done: tr('Сдано · ') + done.length,
          all: tr('Все'),
        };
        return (
          <section className="paper stack">
            <div className="inline between">
              <div className="segments work-filters" role="group" aria-label={tr('Подборка работ')}>
                {(Object.keys(tabs) as Filter[]).map((key) => (
                  <button
                    key={key}
                    className={filter === key ? 'selected' : ''}
                    aria-pressed={filter === key}
                    onClick={() => {
                      if (key === 'active') setRequestedActive(true);
                      if (filter !== key || (key === 'done' && !initial)) go(routes[key]);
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
                {tr('Только домашние задания')}
              </label>
            )}
            {rows.length ? (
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
                  ? tr('Сейчас нет заданий, которые нужно сдать.')
                  : filter === 'done'
                    ? tr('Здесь появятся сданные задания и отзывы преподавателя.')
                    : tr('Новые упражнения появятся после назначения преподавателем.')}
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
  const unavailable = <Empty>{tr('Профиль ученика недоступен.')}</Empty>;
  if (practice)
    return (
      <main className="stack pupil-practice">
        <div className="inline between">
          <a className="pupil-more" href="#works">
            <ArrowLeft size={17} aria-hidden />
            {tr(' Мои работы')}
          </a>
          <a className="button quiet" href="#words">
            <BookMarked size={17} aria-hidden />
            {tr(' Словарь')}
          </a>
        </div>
        <h1>{tr('Самостоятельная практика')}</h1>
        {studentId ? <Independent key={studentId} id={studentId} /> : unavailable}
      </main>
    );
  return (
    <main className="stack">
      <div className="inline between">
        <h1>{tr('Мои работы')}</h1>
        <LearningLinks practice />
      </div>
      {studentId ? <List id={studentId} initial={initial} /> : unavailable}
    </main>
  );
}
