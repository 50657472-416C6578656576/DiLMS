import { locale, tr } from '../../shared/i18n';
import { useState, type ReactNode } from 'react';
import { Students as Directory, StudentPage as Card, listStudents } from '../../features/identity';
import { CopyProgram, PlanningActions, useLessons } from '../../features/planning';
import { availableData, useAccount, useRead } from '../../shared/api/queries';
import { dateLabel, local, today } from '../../shared/lib/time';
import { Empty, Remote } from '../../shared/ui';
import { useLessonClock } from '../shell/lessonClock';
import { timeDifference } from './dates';
import { LessonRows, upcomingLessons } from './LessonRows';

export function Students() {
  const zone = useAccount().timezone;
  const lessons = useLessons(0, zone);
  const now = useLessonClock(lessons.data);
  const next = new Map<number, string>();
  const schedule = availableData(lessons);
  if (schedule) {
    for (const item of upcomingLessons(schedule, now).sort(
      (a, b) => Date.parse(a.start) - Date.parse(b.start),
    )) {
      if (!next.has(item.student_id)) next.set(item.student_id, dateLabel(item.start, zone));
    }
  }
  return (
    <Directory
      nextLessons={schedule ? next : null}
      difference={(studentZone) => timeDifference(new Date(now).toISOString(), studentZone, zone)}
      scheduleNotice={
        <Remote query={lessons}>
          {() =>
            next.size ? (
              <small>
                {tr('Ближайшие занятия · ')}
                {zone}
              </small>
            ) : null
          }
        </Remote>
      }
    />
  );
}

function StudentLessons({ id, month }: { id: number; month: string }) {
  const zone = useAccount().timezone;
  const period = month || today(zone).slice(0, 7);
  const lessons = useLessons(id, zone);
  const now = useLessonClock(lessons.data);
  const students = useRead(['students', false], (signal) => listStudents(signal));
  const [planning, setPlanning] = useState('');
  const monthLessons =
    availableData(lessons)?.filter((item) => local(item.start, zone).startsWith(period)) ?? [];
  const [all, setAll] = useState(false);
  const [count, setCount] = useState(4);
  const monthLabel =
    month &&
    new Date(month + '-01T00:00:00Z').toLocaleDateString(locale, {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });
  return (
    <section className="paper stack" aria-label={tr('Занятия ученика')}>
      <div className="inline between">
        <h2>
          {all ? tr('Все занятия') : month ? tr('Занятия · ') + monthLabel : tr('Ближайшие занятия')}
        </h2>
        {month && <a href={'#student/' + id}>{tr('Ближайшие занятия')}</a>}
        <button
          className="link"
          onClick={() => {
            setAll(!all);
            setCount(4);
          }}
        >
          {all ? (month ? tr('За выбранный месяц') : tr('Только ближайшие')) : tr('Все занятия')}
        </button>
      </div>
      <Remote query={lessons}>
        {(items) => {
          const shown = all ? [...items].reverse() : month ? monthLessons : upcomingLessons(items, now);
          return shown.length ? (
            <>
              <LessonRows
                items={shown.slice(0, count)}
                schedule={items}
                zone={zone}
                studentName={availableData(students)?.find((person) => person.id === id)?.name ?? ''}
              />
              {shown.length > count && (
                <button className="quiet" onClick={() => setCount(count + 10)}>
                  {tr('Показать ещё')}
                </button>
              )}
            </>
          ) : (
            <Empty>
              {all
                ? tr('Пока нет занятий.')
                : month
                  ? tr('Месяц пока свободен.')
                  : tr('Запланированных занятий пока нет.')}{' '}
              {tr('Запланируйте один урок или сразу несколько.')}
            </Empty>
          );
        }}
      </Remote>
      <div className="inline between">
        <a href={'#works/' + id + '/homework'}>{tr('Домашние работы')}</a>
        {availableData(lessons) && (
          <small>
            {tr('Проведено уроков · ')}
            {lessons.data?.filter((item) => item.status === 'completed').length}
          </small>
        )}
      </div>
      <Remote query={students}>
        {(people) =>
          people.some((person) => person.id === id) && (
            <div className="inline teacher-planning">
              <PlanningActions
                inCard
                people={people}
                studentId={id}
                month={period}
                action={planning}
                onAction={setPlanning}
              />
              {!!monthLessons.length && (
                <CopyProgram
                  key={period}
                  month={period}
                  lessons={monthLessons}
                  people={people}
                  zone={zone}
                  source={id}
                />
              )}
            </div>
          )
        }
      </Remote>
    </section>
  );
}

export function StudentPage({
  id,
  children,
  month = '',
}: {
  id: number;
  children: ReactNode;
  month?: string;
}) {
  const zone = useAccount().timezone;
  const difference = (studentZone: string) =>
    timeDifference(new Date().toISOString(), studentZone, zone);
  return (
    <Card key={id} id={id} month={month} difference={difference}>
      <div className="stack">
        <StudentLessons key={month} id={id} month={month} />
        {children}
      </div>
    </Card>
  );
}
