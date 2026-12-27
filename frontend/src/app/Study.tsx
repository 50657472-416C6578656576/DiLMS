import { useAccount, useRead } from '../shared/api/queries';
import { go } from '../shared/lib/navigation';
import { Remote, Empty } from '../shared/ui';
import { listStudents } from '../features/identity';
import { Progress, Bookmark } from '../features/progress';
import { Ledger } from '../features/billing';
import { Words } from '../features/vocabulary';
export default function Study({
  section,
  id,
  month,
}: {
  section: 'words' | 'progress' | 'billing';
  id: number;
  month: string;
}) {
  const user = useAccount();
  const teacher = user.role === 'teacher';
  const students = useRead(['students', false], (signal) =>
    teacher ? listStudents(signal) : Promise.resolve([]),
  );
  return (
    <main className="stack">
      <h1>{{ words: 'Словарь', progress: 'Прогресс', billing: 'Оплата' }[section]}</h1>
      <Remote query={students}>
        {(items) => {
          const student_id = teacher ? id || items[0]?.id : user.student_id;
          if (!student_id) return <Empty>Добавьте ученика, чтобы открыть раздел.</Empty>;
          return (
            <>
              {teacher && (
                <label>
                  Ученик
                  <select
                    value={student_id}
                    onChange={(event) => go(section + '/' + event.target.value)}
                  >
                    {items.map((person) => (
                      <option key={person.id} value={person.id}>
                        {person.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {section === 'progress' ? (
                <Progress key={student_id + '-' + month} initialMonth={month} student_id={student_id} />
              ) : section === 'billing' && teacher ? (
                <Ledger key={student_id} student_id={student_id} />
              ) : (
                <Words
                  key={student_id}
                  student_id={student_id}
                  bookmark={(entry_id) =>
                    teacher ? null : <Bookmark student_id={student_id} source={{ entry_id }} />
                  }
                />
              )}
            </>
          );
        }}
      </Remote>
    </main>
  );
}
