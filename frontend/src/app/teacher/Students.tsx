import { useEffect, useState, type ReactNode } from 'react';
import { Students as Directory, StudentPage as Card, listStudents } from '../../features/identity';
import { CopyProgram, PlanningActions, useLessons } from '../../features/planning';
import { availableData, useAccount, useRead } from '../../shared/api/queries';
import { dateLabel, local, today } from '../../shared/lib/time';
import { Empty, Remote } from '../../shared/ui';
import { LessonRows, upcomingLessons } from './LessonRows';

export function Students() {
  const zone = useAccount().timezone;
  const lessons = useLessons(0, zone);
  const next = new Map<number, string>();
  if (lessons.isSuccess) {
    for (const item of upcomingLessons(lessons.data, Date.now())) {
      if (!next.has(item.student_id)) next.set(item.student_id, dateLabel(item.start, zone));
    }
  }
  return (
    <Directory
      nextLessons={lessons.isSuccess ? next : null}
      scheduleNotice={
        <Remote query={lessons}>
          {() => (next.size ? <small>Ближайшие занятия · {zone}</small> : null)}
        </Remote>
      }
    />
  );
}

function StudentLessons({ id, month }: { id: number; month: string }) {
  const zone = useAccount().timezone;
  const period = month || today(zone).slice(0, 7);
  const lessons = useLessons(id, zone);
  const students = useRead(['students', false], (signal) => listStudents(signal));
  const [planning, setPlanning] = useState('');
  useEffect(() => setPlanning(''), [month]);
  const monthLessons =
    availableData(lessons)?.filter((item) => local(item.start, zone).startsWith(period)) ?? [];
  const [all, setAll] = useState(false);
  const [count, setCount] = useState(4);
  return (
    <section className="paper stack" aria-label="Занятия ученика">
      <div className="inline between">
        <h2>{all ? 'Все занятия' : 'Ближайшие занятия'}</h2>
        <button
          className="link"
          onClick={() => {
            setAll(!all);
            setCount(4);
          }}
        >
          {all ? 'Только ближайшие' : 'Все занятия'}
        </button>
      </div>
      <Remote query={lessons}>
        {(items) => {
          const shown = all ? [...items].reverse() : upcomingLessons(items, Date.now());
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
                  Показать ещё
                </button>
              )}
            </>
          ) : (
            <Empty>{all ? 'Пока нет занятий.' : 'Запланированных занятий пока нет.'}</Empty>
          );
        }}
      </Remote>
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
  return (
    <Card key={id} id={id} month={month}>
      <div className="stack">
        <StudentLessons id={id} month={month} />
        {children}
      </div>
    </Card>
  );
}
