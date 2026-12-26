import { ArrowRight, CalendarRange } from 'lucide-react';
import { listStudents } from '../features/identity';
import { useLessons } from '../features/planning';
import { useWork, editable, assignment, display } from '../features/practice';
import { useAccount, useRead } from '../shared/api/queries';
import { dateLabel, local, today } from '../shared/lib/time';
import { Remote, Empty } from '../shared/ui';
import { Summary } from '../features/notifications';
import { WorkRow, workLink } from './Works';
import { api, read } from '../shared/api/client';

function Recent({ id }: { id: number }) {
  const work = useRead(['assignment', id], (signal) => assignment(id, signal));
  return (
    <Remote query={work}>
      {(item) => (
        <>
          <WorkRow item={item} />
          {item.draft && <p className="answer">Сохранено · {display(item.draft, item)}</p>}
        </>
      )}
    </Remote>
  );
}
function WordShortcut({ id }: { id: number }) {
  const words = useRead(['word-shortcut', id], async (signal) => {
    const result = await read(
      api.GET('/api/v2/students/{student_id}/vocabulary', {
        signal,
        params: { path: { student_id: id }, query: { limit: 1 } },
      }),
    );
    return result.items.length > 0;
  });
  return (
    <Remote query={words}>
      {(available) =>
        available ? (
          <a className="button quiet" href="#quick">
            У меня пять минут · повторить слова <ArrowRight size={17} />
          </a>
        ) : null
      }
    </Remote>
  );
}

function Pending({ id }: { id: number }) {
  const work = useWork(id);
  return (
    <Remote query={work}>
      {(items) => {
        const next = items
          .filter(
            (item) =>
              item.mode === 'homework' &&
              !item.retired &&
              item.lesson_id &&
              (editable(item.status) || item.adaptation?.current),
          )
          .sort(
            (a, b) =>
              Number(b.priority) - Number(a.priority) ||
              (a.due ?? '9999').localeCompare(b.due ?? '9999') ||
              a.id - b.id,
          )[0];
        return (
          <>
            {next?.priority ? (
              <a className="button" href={workLink(next)}>
                У меня пять минут <ArrowRight size={17} />
              </a>
            ) : (
              <WordShortcut id={id} />
            )}
            {next ? <Recent id={next.id} /> : <Empty>Вся домашняя работа сдана.</Empty>}
          </>
        );
      }}
    </Remote>
  );
}

export default function Today() {
  const user = useAccount();
  const teacher = user.role === 'teacher';
  const zone = user.timezone;
  const lessons = useLessons(0, zone);
  const students = useRead(['students', false], (signal) =>
    teacher ? listStudents(signal) : Promise.resolve([]),
  );
  const now = Date.now();
  const current = today(zone);
  return (
    <main className="stack">
      <div className="inline between">
        <h1>Сегодня</h1>
        <span>
          {new Intl.DateTimeFormat('ru-RU', {
            timeZone: zone,
            weekday: 'long',
            day: 'numeric',
            month: 'long',
          }).format(now)}{' '}
          · {zone}
        </span>
      </div>
      <div className="inline">
        <a href="#words">Словарь</a>
        <a href="#progress">Прогресс</a>
        {teacher && (
          <>
            <a href="#billing">Оплата</a>
            <a href="#connections">Подключения</a>
          </>
        )}
      </div>
      <Remote query={lessons}>
        {(items) => {
          const next = items.find(
            (item) => item.status === 'planned' && Date.parse(item.start) + item.duration * 60_000 > now,
          );
          const daily = items.filter(
            (item) => item.status !== 'cancelled' && local(item.start, zone).startsWith(current),
          );
          const name = (id: number) => students.data?.find((person) => person.id === id)?.name;
          return (
            <>
              <section className="hero stack">
                <div className="eyebrow">
                  <CalendarRange size={19} /> Ближайшая встреча
                </div>
                {next ? (
                  <>
                    <h2>{next.title || 'Урок'}</h2>
                    <p>
                      {teacher && name(next.student_id) && name(next.student_id) + ' · '}
                      {dateLabel(next.start, zone)} · {next.duration} мин
                    </p>
                    <div className="inline">
                      <a className="button" href={'#lesson/' + next.id}>
                        Открыть урок <ArrowRight size={17} />
                      </a>
                    </div>
                  </>
                ) : (
                  <>
                    <h2>Новых встреч пока нет</h2>
                    <div className="inline">
                      <a className="button" href={teacher ? '#calendar' : '#works'}>
                        {teacher ? 'Запланировать урок' : 'Мои работы'} <ArrowRight size={17} />
                      </a>
                    </div>
                  </>
                )}
              </section>
              <div className="columns">
                <section className="paper stack">
                  <h2>План на день</h2>
                  {!daily.length && <Empty>Сегодня занятий нет.</Empty>}
                  {daily.map((item) => (
                    <a href={'#lesson/' + item.id} className="row" key={item.id}>
                      <b>{local(item.start, zone).slice(11)}</b>
                      <span>
                        {name(item.student_id)} {item.title}
                      </span>
                      <ArrowRight size={16} />
                    </a>
                  ))}
                </section>
                <section className="paper stack">
                  <h2>{teacher ? 'Проверка' : 'Домашняя работа'}</h2>
                  {teacher ? (
                    <a href="#works">Открыть работы учеников →</a>
                  ) : (
                    user.student_id && <Pending id={user.student_id} />
                  )}
                </section>
              </div>
            </>
          );
        }}
      </Remote>
      <Summary />
    </main>
  );
}
