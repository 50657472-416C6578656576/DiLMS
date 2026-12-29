import { tr } from '../../shared/i18n';
import { useState } from 'react';
import { Pencil } from 'lucide-react';
import type { Teacher } from '../../features/content';
import { listStudents } from '../../features/identity';
import { EditLesson, useLessons } from '../../features/planning';
import { availableData, useAccount, useRead } from '../../shared/api/queries';
import { local } from '../../shared/lib/time';
import { Empty, Remote } from '../../shared/ui';
import { timeDifference } from './dates';

type Meeting = Teacher['lesson'];

export function OwnerLink({ lesson }: { lesson: Meeting }) {
  const { timezone } = useAccount();
  const students = useRead(['students', false], (signal) => listStudents(signal));
  const owner = availableData(students)?.find((person) => person.id === lesson.student_id);
  const difference = owner && timeDifference(lesson.start, owner.timezone, timezone);
  return (
    <a className="inline" href={'#student/' + lesson.student_id}>
      ← {owner?.name || tr('К ученику')}
      {difference && (
        <span className="desk-difference" title={tr('Разница с вашим временем в начале занятия')}>
          {difference}
        </span>
      )}
    </a>
  );
}

function Editor({ lesson, close }: { lesson: Meeting; close: () => void }) {
  const { timezone } = useAccount();
  const month = local(lesson.start, timezone).slice(0, 7);
  const schedule = useLessons(lesson.student_id, timezone, month);
  const students = useRead(['students', false], (signal) => listStudents(signal));
  return (
    <Remote query={schedule}>
      {(items) => {
        const current = items.find((item) => item.id === lesson.id);
        return current && 'published' in current ? (
          <EditLesson
            lesson={current}
            others={items}
            zone={timezone}
            studentName={
              availableData(students)?.find((person) => person.id === lesson.student_id)?.name
            }
            onClose={close}
          />
        ) : (
          <Empty>
            {tr('Встреча перемещена или недоступна.')}{' '}
            <a href={'#calendar/' + lesson.student_id}>{tr('К расписанию')}</a>
          </Empty>
        );
      }}
    </Remote>
  );
}

export function EditMeeting({ lesson }: { lesson: Meeting }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="quiet" aria-haspopup="dialog" onClick={() => setOpen(!open)}>
        <Pencil size={16} />
        {tr('Изменить урок')}
      </button>
      {open && <Editor lesson={lesson} close={() => setOpen(false)} />}
    </>
  );
}
