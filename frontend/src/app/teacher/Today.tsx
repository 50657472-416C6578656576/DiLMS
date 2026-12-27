import {
  ArrowRight,
  BookMarked,
  CalendarDays,
  CalendarPlus,
  ChartNoAxesCombined,
  Clock3,
  EyeOff,
  Plug,
  Plus,
  UserPlus,
  Video,
} from 'lucide-react';
import { listStudents } from '../../features/identity';
import { useLessons, type Lesson } from '../../features/planning';
import { useAccount, useRead } from '../../shared/api/queries';
import { safeUrl } from '../../shared/lib/navigation';
import { local, today } from '../../shared/lib/time';
import { Empty, Remote } from '../../shared/ui';
import { DayHeading, MeetingBanner } from '../home';
import { LessonRows, StudentName, type Roster, upcomingLessons } from './LessonRows';
import { meetingTime } from './dates';
import { useReviewQueue } from './queue';
import { ReviewRows } from './ReviewRows';

function NextLesson({
  lesson,
  roster,
  zone,
  now,
}: {
  lesson: Lesson | undefined;
  roster: Roster;
  zone: string;
  now: number;
}) {
  if (!lesson) {
    const first = !roster.size;
    return (
      <MeetingBanner
        eyebrow="Ваша студия"
        title={first ? 'Первый урок начинается здесь' : 'Пора запланировать урок'}
        detail={
          first
            ? 'Создайте профиль ученика и отправьте ему код приглашения.'
            : 'Выберите время и тему. Остальное можно подготовить позже.'
        }
      >
        {first ? (
          <a className="button" href="#students">
            <UserPlus size={18} /> Добавить ученика
          </a>
        ) : (
          <a className="button" href="#calendar/0/new">
            <CalendarPlus size={18} /> Запланировать урок
          </a>
        )}
      </MeetingBanner>
    );
  }
  const call = safeUrl(
    ('call_url' in lesson && lesson.call_url) || roster.get(lesson.student_id)?.call_url,
  );
  return (
    <MeetingBanner
      eyebrow={Date.parse(lesson.start) <= now ? 'Идёт занятие' : 'Ближайшее занятие'}
      title={lesson.title || 'Без темы'}
      detail={
        <>
          {roster.has(lesson.student_id) && (
            <a className="meeting-pupil" href={'#student/' + lesson.student_id}>
              <StudentName lesson={lesson} roster={roster} zone={zone} />
            </a>
          )}
          <span className="inline">
            <Clock3 size={17} /> {meetingTime(lesson, zone, today(zone))}
          </span>
          {'published' in lesson && !lesson.published && (
            <span className="inline">
              <EyeOff size={17} /> Скрыто
            </span>
          )}
        </>
      }
    >
      <a className="button" href={'#lesson/' + lesson.id}>
        Открыть урок <ArrowRight size={17} />
      </a>
      {call && (
        <a className="button quiet" href={call} target="_blank" rel="noreferrer">
          <Video size={18} /> Видеовстреча
        </a>
      )}
    </MeetingBanner>
  );
}

export default function Today() {
  const zone = useAccount().timezone;
  const students = useRead(['students', false], (signal) => listStudents(signal));
  const lessons = useLessons(0, zone);
  const queue = useReviewQueue();
  const now = Date.now();
  const current = today(zone);
  const roster = new Map(students.data?.map((student) => [student.id, student]));
  const upcoming = upcomingLessons(lessons.data ?? [], now);
  const nextId = upcoming[0]?.student_id;
  const reviewFirst =
    queue.isSuccess &&
    queue.data.total > 0 &&
    !upcoming.some((item) => local(item.start, zone).startsWith(current));
  const daily =
    lessons.data?.filter(
      (lesson) => lesson.status !== 'cancelled' && local(lesson.start, zone).startsWith(current),
    ) ?? [];
  return (
    <main className="stack studio-today">
      <DayHeading>
        <div className="inline teacher-planning">
          <a href="#billing">Оплата</a>
          {students.isSuccess && !!roster.size && (
            <a className="button quiet" href="#calendar/0/series">
              <CalendarDays size={17} /> План на месяц
            </a>
          )}
          {lessons.isSuccess && !!upcoming.length && (
            <a className="button" href="#calendar/0/new">
              <Plus size={18} /> Новое занятие
            </a>
          )}
        </div>
      </DayHeading>
      {students.isSuccess && lessons.isSuccess && (
        <NextLesson lesson={upcoming[0]} zone={zone} roster={roster} now={now} />
      )}
      <div className="desk-grid" data-priority={reviewFirst || undefined}>
        <section className="paper stack" aria-label="Расписание">
          <div className="inline between">
            <h2>{daily.length ? 'Расписание на сегодня' : 'Ближайшие уроки'}</h2>
            <a className="inline teacher-more" href="#calendar">
              Календарь <ArrowRight size={16} />
            </a>
          </div>
          <Remote query={lessons}>
            {(schedule) => (
              <Remote query={students}>
                {() => (
                  <>
                    <LessonRows
                      schedule={schedule}
                      items={daily.length ? daily : upcoming.slice(0, 4)}
                      zone={zone}
                      roster={roster}
                      sameDay={!!daily.length}
                    />
                    {!daily.length && !upcoming.length && (
                      <Empty>Расписание свободно. Здесь появятся запланированные встречи.</Empty>
                    )}
                  </>
                )}
              </Remote>
            )}
          </Remote>
        </section>
        <section className="paper stack" aria-label="На проверку">
          <div className="inline between">
            <h2>На проверку{queue.isSuccess && ' · ' + queue.data.total}</h2>
            <a className="inline teacher-more" href="#works">
              Все работы <ArrowRight size={16} />
            </a>
          </div>
          <Remote query={queue}>{({ items }) => <ReviewRows items={items.slice(0, 4)} />}</Remote>
        </section>
      </div>
      <div className="inline teacher-tools">
        <a className="inline" href={nextId ? '#words/' + nextId : '#words'}>
          <BookMarked size={17} /> Словарь
        </a>
        <a className="inline" href={nextId ? '#progress/' + nextId : '#progress'}>
          <ChartNoAxesCombined size={17} /> Прогресс
        </a>
        <a className="inline" href="#connections">
          <Plug size={17} /> ChatGPT и MCP
        </a>
      </div>
    </main>
  );
}
