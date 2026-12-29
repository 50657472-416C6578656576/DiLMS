import { tr } from '../../shared/i18n';
import { useState } from 'react';
import { ArrowRight, CalendarPlus, Clock3, EyeOff, UserPlus, Video } from 'lucide-react';
import { BillingOverview } from '../../features/billing';
import { listStudents } from '../../features/identity';
import { PlanningActions, useLessons, type Lesson } from '../../features/planning';
import { availableData, useAccount, useRead } from '../../shared/api/queries';
import { safeUrl } from '../../shared/lib/navigation';
import { local, today } from '../../shared/lib/time';
import { Empty, Remote } from '../../shared/ui';
import { DayHeading, MeetingBanner } from '../home';
import { LessonRows, StudentName, type Roster, upcomingLessons } from './LessonRows';
import { useLessonClock } from '../shell/lessonClock';
import { meetingTime } from './dates';
import { useReviewQueue } from './queue';
import { ReviewRows } from './ReviewRows';

function NextLesson({
  lesson,
  roster,
  zone,
  now,
  onNew,
}: {
  lesson: Lesson | undefined;
  roster: Roster;
  zone: string;
  now: number;
  onNew: () => void;
}) {
  if (!lesson) {
    const first = !roster.size;
    return (
      <MeetingBanner
        eyebrow={tr('Ваша студия')}
        title={first ? tr('Первый урок начинается здесь') : tr('Пора запланировать урок')}
        detail={
          first
            ? tr('Создайте профиль ученика и отправьте ему код приглашения.')
            : tr('Выберите время и тему. Остальное можно подготовить позже.')
        }
      >
        {first ? (
          <a className="button" href="#students">
            <UserPlus size={18} />
            {tr(' Добавить ученика')}
          </a>
        ) : (
          <button className="button" aria-haspopup="dialog" onClick={onNew}>
            <CalendarPlus size={18} />
            {tr(' Запланировать урок')}
          </button>
        )}
      </MeetingBanner>
    );
  }
  const call = safeUrl(
    ('call_url' in lesson && lesson.call_url) || roster.get(lesson.student_id)?.call_url,
  );
  return (
    <MeetingBanner
      eyebrow={Date.parse(lesson.start) <= now ? tr('Идёт занятие') : tr('Ближайшее занятие')}
      title={lesson.title || tr('Без темы')}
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
              <EyeOff size={17} />
              {tr(' Скрыто')}
            </span>
          )}
        </>
      }
    >
      <a className="button" href={'#lesson/' + lesson.id}>
        {tr('Открыть урок ')}
        <ArrowRight size={17} />
      </a>
      {call && (
        <a className="button quiet" href={call} target="_blank" rel="noreferrer">
          <Video size={18} />
          {tr(' Видеовстреча')}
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
  const [planning, setPlanning] = useState('');
  const now = useLessonClock(lessons.data);
  const current = today(zone);
  const people = availableData(students);
  const roster = new Map(people?.map((student) => [student.id, student]));
  const upcoming = upcomingLessons(lessons.data ?? [], now).sort(
    (a, b) => Date.parse(a.start) - Date.parse(b.start),
  );
  const reviewFirst =
    queue.isSuccess &&
    queue.data.total > 0 &&
    !upcoming.some((item) => local(item.start, zone).startsWith(current));
  const daily = lessons.data?.filter((lesson) => local(lesson.start, zone).startsWith(current)) ?? [];
  return (
    <main className="stack studio-today">
      <DayHeading>
        <div className="inline teacher-planning">
          <BillingOverview />
          {people && !!roster.size && (
            <PlanningActions
              people={people}
              studentId={0}
              month={current.slice(0, 7)}
              action={planning}
              onAction={setPlanning}
              hideLesson={!upcoming.length}
            />
          )}
        </div>
      </DayHeading>
      {students.isSuccess && lessons.isSuccess && (
        <NextLesson
          lesson={upcoming[0]}
          zone={zone}
          roster={roster}
          now={now}
          onNew={() => setPlanning('new')}
        />
      )}
      <div className="desk-grid" data-priority={reviewFirst || undefined}>
        <section className="paper stack" aria-label={tr('Расписание')}>
          <div className="inline between">
            <h2>{daily.length ? tr('Расписание на сегодня') : tr('Ближайшие уроки')}</h2>
            <a className="inline teacher-more" href="#calendar">
              {tr('Календарь ')}
              <ArrowRight size={16} />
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
                      <Empty>{tr('Расписание свободно. Здесь появятся запланированные встречи.')}</Empty>
                    )}
                  </>
                )}
              </Remote>
            )}
          </Remote>
        </section>
        <section className="paper stack" aria-label={tr('На проверку')}>
          <div className="inline between">
            <h2>
              {tr('На проверку')}
              {queue.isSuccess && ' · ' + queue.data.total}
            </h2>
            <a className="inline teacher-more" href="#works">
              {tr('Все работы ')}
              <ArrowRight size={16} />
            </a>
          </div>
          <Remote query={queue}>{({ items }) => <ReviewRows items={items.slice(0, 4)} />}</Remote>
        </section>
      </div>
    </main>
  );
}
