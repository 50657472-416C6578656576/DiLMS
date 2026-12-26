import { Schedule } from '../features/planning';
import { listStudents } from '../features/identity';
import { useAccount, useRead } from '../shared/api/queries';
import { Remote } from '../shared/ui';
import { today } from '../shared/lib/time';

export default function Calendar({ month, studentId }: { month: string; studentId: number }) {
  const user = useAccount();
  const people = useRead(['students', false], (signal) =>
    user.role === 'teacher' ? listStudents(signal) : Promise.resolve([]),
  );
  return (
    <Remote query={people}>
      {(items) => (
        <Schedule
          people={items}
          month={month || today(user.timezone).slice(0, 7)}
          studentId={studentId}
        />
      )}
    </Remote>
  );
}
