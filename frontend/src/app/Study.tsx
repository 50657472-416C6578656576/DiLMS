import { useState } from 'react';
import { useAccount, useRead } from '../shared/api/queries';
import { go } from '../shared/lib/navigation';
import { Remote, Empty } from '../shared/ui';
import { listStudents } from '../features/identity';
import { Progress, Bookmark } from '../features/progress';
import { Ledger } from '../features/billing';
import { Words } from '../features/vocabulary';

type People = Awaited<ReturnType<typeof listStudents>>;
function StudentPicker({
  section,
  items,
  id,
}: {
  section: string;
  items: People;
  id: number | undefined;
}) {
  return (
    <label>
      Ученик
      <select value={id ?? ''} onChange={(event) => go(section + '/' + event.target.value)}>
        {!id && (
          <option value="" disabled>
            Ученик недоступен
          </option>
        )}
        {items.map((person) => (
          <option key={person.id} value={person.id}>
            {person.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function Billing({ items, id }: { items: People; id: number }) {
  // A background refresh can reorder pupils while a payment is being entered.
  const [selected] = useState(id || items[0]?.id);
  const billed = items.find((person) => person.id === selected && !person.archived);
  return (
    <>
      <StudentPicker section="billing" items={items} id={billed?.id} />
      {billed ? (
        <Ledger key={billed.id} student_id={billed.id} studentName={billed.name} />
      ) : (
        <Empty>Оплата недоступна. Выберите активного ученика.</Empty>
      )}
    </>
  );
}

export default function Study({
  section,
  id,
  month,
  wordId,
}: {
  section: 'words' | 'progress' | 'billing';
  id: number;
  month: string;
  wordId?: number | undefined;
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
          if (
            section === 'words' &&
            (teacher
              ? (!id && wordId !== undefined) ||
                !items.some((person) => person.id === student_id && !person.archived)
              : user.role !== 'student' || (!!id && id !== user.student_id))
          )
            return (
              <>
                {teacher && !!items.length && (
                  <StudentPicker section={section} items={items} id={undefined} />
                )}
                <Empty>
                  {wordId !== undefined
                    ? 'Слово из закладки недоступно в этом словаре.'
                    : items.length
                      ? 'Словарь недоступен. Выберите активного ученика.'
                      : 'Добавьте ученика, чтобы открыть раздел.'}
                </Empty>
              </>
            );
          if (!student_id) return <Empty>Добавьте ученика, чтобы открыть раздел.</Empty>;
          if (section === 'billing')
            return teacher ? (
              <Billing key={id} id={id} items={items} />
            ) : (
              <Empty>Оплата доступна преподавателю.</Empty>
            );
          return (
            <>
              {teacher && <StudentPicker section={section} items={items} id={student_id} />}
              {section === 'progress' ? (
                <Progress key={student_id + '-' + month} initialMonth={month} student_id={student_id} />
              ) : (
                <Words
                  key={student_id}
                  student_id={student_id}
                  wordId={wordId}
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
