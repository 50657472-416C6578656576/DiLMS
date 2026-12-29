import { tr } from '../../shared/i18n';
import { useState } from 'react';
import { PlanDialog } from '../../features/content';
import { ClipboardList, ChevronRight, Pencil } from 'lucide-react';
import { EditLesson, MoveToTrash, type Lesson, type People } from '../../features/planning';
import { local, today } from '../../shared/lib/time';
import { statusName } from '../../shared/ui';
import { shortDate, timeDifference } from './dates';
import './teacher.css';

export type Roster = ReadonlyMap<number, Pick<People[number], 'name' | 'timezone' | 'call_url'>>;

export function StudentName({ lesson, roster, zone }: { lesson: Lesson; roster: Roster; zone: string }) {
  const student = roster.get(lesson.student_id);
  if (!student) return null;
  const offset = timeDifference(lesson.start, student.timezone, zone);
  return (
    <span>
      {student.name}
      {offset && (
        <span className="desk-difference" title={tr('Разница с вашим временем в начале занятия')}>
          {offset}
        </span>
      )}
    </span>
  );
}

export function upcomingLessons(items: Lesson[], now: number) {
  return items.filter(
    (item) => item.status === 'planned' && Date.parse(item.start) + item.duration * 60_000 > now,
  );
}

export function LessonRows({
  items,
  zone,
  roster,
  sameDay = false,
  schedule,
  studentName,
}: {
  items: Lesson[];
  zone: string;
  roster?: Roster;
  sameDay?: boolean;
  schedule?: Lesson[];
  studentName?: string;
}) {
  const [plan, setPlan] = useState<number>();
  const [editing, setEditing] = useState<number>();
  const selected = schedule?.find((lesson) => lesson.id === editing);
  const current = today(zone);
  const rows = items.map((item) => {
    const when = local(item.start, zone);
    const edit = schedule && 'published' in item ? item : null;
    return (
      <div className="desk-lesson" key={item.id}>
        <div className="row desk-lesson-line">
          <a className="desk-row" href={'#lesson/' + item.id}>
            <time dateTime={item.start}>
              {sameDay ? when.slice(11) : shortDate(when.slice(0, 10), current)}
              <small>{sameDay ? item.duration + tr(' мин') : when.slice(11)}</small>
            </time>
            <span className="desk-row-copy">
              <strong>{item.title || tr('Без темы')}</strong>
              <small className="desk-detail">
                {roster && <StudentName lesson={item} roster={roster} zone={zone} />}
                <span className="desk-status" data-status={item.status}>
                  {statusName(item.status)}
                </span>
                {'published' in item && !item.published && <span>{tr('Скрыто')}</span>}
              </small>
            </span>
            {!edit && <ChevronRight size={17} />}
          </a>
          {edit && (
            <div className="quick-lesson-actions">
              {studentName !== undefined && (
                <button
                  className="quiet"
                  type="button"
                  aria-haspopup="dialog"
                  aria-label={tr('План урока · ') + (item.title || tr('Без темы'))}
                  title={tr('План урока')}
                  onClick={() => setPlan(item.id)}
                >
                  <ClipboardList size={16} />
                </button>
              )}
              <button
                className="quiet"
                type="button"
                aria-haspopup="dialog"
                aria-label={tr('Изменить занятие · ') + (item.title || tr('Без темы'))}
                onClick={() => setEditing(item.id)}
              >
                <Pencil size={16} />
              </button>
              <MoveToTrash
                lesson={edit}
                studentName={studentName ?? roster?.get(edit.student_id)?.name}
                compact
              />
            </div>
          )}
        </div>
      </div>
    );
  });
  return (
    <>
      {rows}
      {plan !== undefined && <PlanDialog lessonId={plan} close={() => setPlan(undefined)} />}
      {selected && 'published' in selected && (
        <EditLesson
          key={selected.id}
          lesson={selected}
          others={schedule ?? []}
          studentName={studentName ?? roster?.get(selected.student_id)?.name}
          zone={zone}
          onClose={() => setEditing(undefined)}
        />
      )}
    </>
  );
}
