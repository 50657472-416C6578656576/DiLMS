import { tr } from '../../shared/i18n';
import { ArrowRight, ChevronRight, Clock3, Video } from 'lucide-react';
import { useLessons, type Lesson } from '../../features/planning';
import { useHome } from '../../features/notifications';
import { safeUrl } from '../../shared/lib/navigation';
import { useLessonClock } from '../shell/lessonClock';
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
  const home = useHome();
  const now = useLessonClock(lessons.data);
  const day = today(zone);
  const items = lessons.data ?? [];
  const upcoming = items.filter((item) => item.status === 'planned' && endsAt(item) > now);
  const daily = items.filter(
    (item) => item.status !== 'cancelled' && local(item.start, zone).startsWith(day),
  );
  const cancellations = items.filter(
    (item) => item.status === 'cancelled' && local(item.start, zone).startsWith(day),
  );
  const schedule = daily.length ? daily : upcoming.slice(0, 4);
  const next = lessons.isSuccess ? upcoming[0] : undefined;
  const start = next && local(next.start, zone);
  const destination = home.isSuccess ? home.data.lessons?.[0] : undefined;
  const call =
    next &&
    home.isSuccess &&
    destination?.id === next.id &&
    destination.version === next.version &&
    Date.parse(destination.start) === Date.parse(next.start) &&
    destination.duration === next.duration
      ? safeUrl(home.data.next_call_url)
      : undefined;
  const active = activeWorks(work.data ?? []);
  const first = active[0];
  return (
    <>
      {next && start ? (
        <MeetingBanner
          eyebrow={Date.parse(next.start) <= now ? tr('Идёт занятие') : tr('Ближайшее занятие')}
          title={next.title || tr('Урок')}
          detail={
            <span className="inline">
              <Clock3 size={17} />
              {shortDate(start.slice(0, 10), day)}, {start.slice(11)}–
              {local(new Date(endsAt(next)).toISOString(), zone).slice(11)}
            </span>
          }
        >
          <a className="button" href={'#lesson/' + next.id}>
            {tr('Открыть урок ')}
            <ArrowRight size={17} />
          </a>
          {call && (
            <a className="button quiet" href={call} target="_blank" rel="noreferrer">
              <Video size={18} />
              {tr(' К звонку')}
            </a>
          )}
        </MeetingBanner>
      ) : (
        lessons.isSuccess &&
        work.isSuccess && (
          <MeetingBanner
            eyebrow={first?.priority ? tr('Главное задание') : tr('Мой английский')}
            title={first ? tr('Время для практики') : tr('Пока нет новых занятий')}
            detail={first ? null : tr('Когда преподаватель добавит занятие, оно появится здесь.')}
          >
            <a className="button" href={first ? workLink(first) : '#words'}>
              {first ? tr('Открыть задание') : tr('Открыть словарь')} <ArrowRight size={17} />
            </a>
          </MeetingBanner>
        )
      )}
      <LearningLinks practice />
      <div className="desk-grid" data-priority={!!first || undefined}>
        <section className="paper stack" aria-label={tr('Расписание')}>
          <div className="inline between">
            <h2>{daily.length ? tr('Расписание на сегодня') : tr('Ближайшие уроки')}</h2>
            <a className="pupil-more" href="#calendar">
              {tr('Все уроки ')}
              <ArrowRight size={16} />
            </a>
          </div>
          {lessons.isSuccess &&
            cancellations.map((item) => (
              <p className="inline" key={item.id}>
                <span className="pupil-status" data-status="cancelled">
                  {tr('Сегодня отменено')}
                </span>
                <time dateTime={item.start}>{local(item.start, zone).slice(11)}</time>
                {item.title || tr('Урок')}
              </p>
            ))}
          <Remote query={lessons}>
            {() =>
              schedule.length
                ? schedule.map((lesson) => {
                    const when = local(lesson.start, zone);
                    const current =
                      lesson.status === 'planned' &&
                      Date.parse(lesson.start) <= now &&
                      now < endsAt(lesson);
                    return (
                      <a className="row pupil-row" key={lesson.id} href={'#lesson/' + lesson.id}>
                        <time className="pupil-time" dateTime={lesson.start}>
                          {daily.length ? when.slice(11) : shortDate(when.slice(0, 10), day)}
                          <small>{daily.length ? lesson.duration + tr(' мин') : when.slice(11)}</small>
                        </time>
                        <div className="pupil-copy">
                          <strong>{lesson.title || tr('Урок')}</strong>
                          <small className="pupil-status" data-status={lesson.status}>
                            {current ? tr('Сейчас') : statusName(lesson.status)}
                          </small>
                        </div>
                        <ChevronRight size={17} />
                      </a>
                    );
                  })
                : !cancellations.length && (
                    <Empty>{tr('Расписание свободно. Здесь появятся запланированные встречи.')}</Empty>
                  )
            }
          </Remote>
        </section>
        <section className="paper stack" aria-label={tr('Домашняя работа')}>
          <div className="inline between">
            <h2>{tr('Домашняя работа')}</h2>
            <a className="pupil-more" href="#works">
              {tr('Все работы ')}
              <ArrowRight size={16} />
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
                  <Empty>{tr('Всё сделано. Сейчас нет заданий, которые нужно сдать.')}</Empty>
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
      {user.student_id ? (
        <Desk id={user.student_id} />
      ) : (
        <Empty>{tr('Профиль ученика недоступен.')}</Empty>
      )}
    </main>
  );
}
