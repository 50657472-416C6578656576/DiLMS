import { ArrowRight, ChevronRight, Clock3 } from 'lucide-react';
import { useLessons, type Lesson } from '../../features/planning';
import { useWork } from '../../features/practice';
import { useAccount } from '../../shared/api/queries';
import { local, today } from '../../shared/lib/time';
import { Empty, Remote, statusName } from '../../shared/ui';
import { DayHeading, MeetingBanner } from '../home';
import { LearningLinks, ShortSession, WorkList } from './WorkList';
import { activeWorks, shortDate, workLink } from './work';

function endsAt(lesson: Lesson) {
  return Date.parse(lesson.start) + lesson.duration * 60_000;
}

function Desk({ id }: { id: number }) {
  const zone = useAccount().timezone;
  const lessons = useLessons(0, zone);
  const work = useWork(id);
  const now = Date.now();
  const day = today(zone);
  const items = lessons.data ?? [];
  const upcoming = items.filter((item) => item.status === 'planned' && endsAt(item) > now);
  const daily = items.filter(
    (item) => item.status !== 'cancelled' && local(item.start, zone).startsWith(day),
  );
  const schedule = daily.length ? daily : upcoming.slice(0, 4);
  const next = lessons.isSuccess ? upcoming[0] : undefined;
  const start = next && local(next.start, zone);
  const active = activeWorks(work.data ?? []);
  const first = active[0];
  return (
    <>
      {next && start ? (
        <MeetingBanner
          eyebrow={Date.parse(next.start) <= now ? 'Идёт занятие' : 'Ближайшее занятие'}
          title={next.title || 'Урок'}
          detail={
            <span className="inline">
              <Clock3 size={17} />
              {shortDate(start.slice(0, 10), day)}, {start.slice(11)}–
              {local(new Date(endsAt(next)).toISOString(), zone).slice(11)}
            </span>
          }
        >
          <a className="button" href={'#lesson/' + next.id}>
            Открыть урок <ArrowRight size={17} />
          </a>
        </MeetingBanner>
      ) : (
        lessons.isSuccess &&
        work.isSuccess && (
          <MeetingBanner
            eyebrow="Мой английский"
            title={first ? 'Время для практики' : 'Пока нет новых занятий'}
            detail={
              first
                ? 'Вернитесь к заданиям в своём темпе.'
                : 'Когда преподаватель добавит занятие, оно появится здесь.'
            }
          >
            <a className="button" href={first ? workLink(first) : '#words'}>
              {first ? 'Открыть задание' : 'Открыть словарь'} <ArrowRight size={17} />
            </a>
          </MeetingBanner>
        )
      )}
      <div className="desk-grid" data-priority={!!first || undefined}>
        <section className="paper stack" aria-label="Расписание">
          <div className="inline between">
            <h2>{daily.length ? 'Расписание на сегодня' : 'Ближайшие уроки'}</h2>
            <a className="pupil-more" href="#calendar">
              Все уроки <ArrowRight size={16} />
            </a>
          </div>
          <Remote query={lessons}>
            {() =>
              schedule.length ? (
                schedule.map((lesson) => {
                  const when = local(lesson.start, zone);
                  const current =
                    lesson.status === 'planned' &&
                    Date.parse(lesson.start) <= now &&
                    now < endsAt(lesson);
                  return (
                    <a className="row pupil-row" key={lesson.id} href={'#lesson/' + lesson.id}>
                      <time className="pupil-time" dateTime={lesson.start}>
                        {daily.length ? when.slice(11) : shortDate(when.slice(0, 10), day)}
                        <small>{daily.length ? lesson.duration + ' мин' : when.slice(11)}</small>
                      </time>
                      <div className="pupil-copy">
                        <strong>{lesson.title || 'Урок'}</strong>
                        <small className="pupil-status" data-status={lesson.status}>
                          {current ? 'Сейчас' : statusName(lesson.status)}
                        </small>
                      </div>
                      <ChevronRight size={17} />
                    </a>
                  );
                })
              ) : (
                <Empty>Расписание свободно. Здесь появятся запланированные встречи.</Empty>
              )
            }
          </Remote>
        </section>
        <section className="paper stack" aria-label="Домашняя работа">
          <div className="inline between">
            <h2>Домашняя работа</h2>
            <a className="pupil-more" href="#works">
              Все работы <ArrowRight size={16} />
            </a>
          </div>
          <Remote query={work}>
            {() => (
              <>
                <ShortSession id={id} active={active} />
                {first ? (
                  <WorkList
                    items={active.slice(0, 4)}
                    titles={
                      new Map(lessons.isSuccess ? items.map((lesson) => [lesson.id, lesson.title]) : [])
                    }
                    nextId={first.id}
                  />
                ) : (
                  <Empty>Всё сделано. Сейчас нет заданий, которые нужно сдать.</Empty>
                )}
              </>
            )}
          </Remote>
        </section>
      </div>
    </>
  );
}

export default function Today() {
  const user = useAccount();
  return (
    <main className="stack studio-today">
      <DayHeading />
      {user.student_id ? <Desk id={user.student_id} /> : <Empty>Профиль ученика недоступен.</Empty>}
      <LearningLinks practice />
    </main>
  );
}
