import { tr } from '../shared/i18n';
import { useState } from 'react';
import { Schedule, usePlans } from '../features/planning';
import { listStudents } from '../features/identity';
import { useAccount, useRead } from '../shared/api/queries';
import { Empty, Remote } from '../shared/ui';
import { today } from '../shared/lib/time';
import './student/student.css';
import './PupilCalendar.css';

function GoalText({ goal }: { goal: string }) {
  const [expanded, setExpanded] = useState(false);
  if (goal.length <= 120 && goal.split('\n').length <= 3) return goal;
  const preview = goal.replace(/\s+/g, ' ');
  return (
    <>
      <div>{expanded ? goal : preview.slice(0, 120) + (preview.length > 120 ? '…' : '')}</div>
      <button className="link" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? tr('Свернуть цель') : tr('Показать цель полностью')}
      </button>
    </>
  );
}

function MonthGoal({ studentId, month }: { studentId: number; month: string }) {
  const plans = usePlans(studentId);
  const goal = plans.data?.find((item) => item.month === month)?.goal.trim();
  if (plans.isSuccess && !goal) return null;
  return (
    <section className="hint calendar-goal" aria-label={tr('Цель месяца')}>
      {plans.isError ? (
        <h2 className="eyebrow">{tr('Не удалось обновить цель месяца')}</h2>
      ) : (
        goal && <h2 className="eyebrow">{tr('Цель месяца')}</h2>
      )}
      <Remote query={plans}>{() => goal && <GoalText goal={goal} />}</Remote>
    </section>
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
              {tr('Ученик недоступен. ')}
              <a href="#calendar">{tr('Вернуться к расписанию')}</a>
            </Empty>
          </main>
        ) : (
          <Schedule
            key={[studentId, period, action, day].join('/')}
            initialDay={day}
            people={items}
            loadArchived={(signal) => listStudents(signal, true)}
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
