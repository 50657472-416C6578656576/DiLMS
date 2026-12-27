import { useState, type ReactNode } from 'react';
import { CalendarDays, Plus } from 'lucide-react';
import { Students as Directory, StudentPage as Card } from '../../features/identity';
import { useLessons } from '../../features/planning';
import { useAccount } from '../../shared/api/queries';
import { dateLabel, today } from '../../shared/lib/time';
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
              <LessonRows items={shown.slice(0, count)} zone={zone} />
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
      <div className="inline teacher-planning">
        <a className="button quiet" href={'#calendar/' + id + '/series/' + period}>
          <CalendarDays size={17} /> План на месяц
        </a>
        <a className="button" href={'#calendar/' + id + '/new/' + period}>
          <Plus size={17} /> Новое занятие
        </a>
      </div>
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
