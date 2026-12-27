import { Schedule, usePlans } from '../features/planning';
import { listStudents } from '../features/identity';
import { useAccount, useRead } from '../shared/api/queries';
import { Empty, Remote } from '../shared/ui';
import { today } from '../shared/lib/time';

function MonthGoal({ studentId, month }: { studentId: number; month: string }) {
  const plans = usePlans(studentId);
  return (
    <Remote query={plans}>
      {(items) => {
        const goal = items.find((item) => item.month === month)?.goal.trim();
        return goal ? (
          <div className="hint calendar-goal">
            <h2 className="eyebrow">Цель месяца</h2>
            {goal}
          </div>
        ) : null;
      }}
    </Remote>
  );
}

export default function Calendar({
  month,
  studentId,
  action = '',
  day = '',
}: {
  month: string;
  studentId: number;
  action?: string;
  day?: string;
}) {
  const user = useAccount();
  const teacher = user.role === 'teacher';
  const period = month || today(user.timezone).slice(0, 7);
  const people = useRead(['students', false], (signal) =>
    teacher ? listStudents(signal) : Promise.resolve([]),
  );
  return (
    <Remote query={people}>
      {(items) =>
        teacher && studentId && !items.some((student) => student.id === studentId) ? (
          <main>
            <Empty>
              Ученик недоступен. <a href="#calendar">Вернуться к расписанию</a>
            </Empty>
          </main>
        ) : (
          <Schedule
            key={[studentId, period, action, day].join('/')}
            initialDay={day}
            people={items}
            month={period}
            studentId={teacher ? studentId : 0}
            action={teacher ? action : ''}
          >
            {user.role === 'student' && user.student_id && (
              <MonthGoal studentId={user.student_id} month={period} />
            )}
          </Schedule>
        )
      }
    </Remote>
  );
}
