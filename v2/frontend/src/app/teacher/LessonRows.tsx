import { useEffect, useRef, useState } from 'react';
import { ChevronRight, Pencil, X } from 'lucide-react';
import { EditLesson, MoveToTrash, type Lesson, type People } from '../../features/planning';
import { canLeave } from '../../shared/lib/navigation';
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
        <span className="desk-difference" title="Разница с вашим временем в начале занятия">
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
}: {
  items: Lesson[];
  zone: string;
  roster?: Roster;
  sameDay?: boolean;
  schedule?: Lesson[];
}) {
  const [editing, setEditing] = useState<number>();
  const editor = useRef<HTMLDivElement>(null);
  const selected = schedule?.find((lesson) => lesson.id === editing);
  useEffect(() => {
    editor.current?.scrollIntoView?.({ block: 'nearest' });
  }, [editing]);
  function toggle(id: number) {
    if (!selected || canLeave()) setEditing(editing === id ? undefined : id);
  }
  const current = today(zone);
  const rows = items.map((item) => {
    const when = local(item.start, zone);
    const edit = schedule && 'published' in item ? item : null;
    const expanded = editing === item.id;
    return (
      <div className="desk-lesson" key={item.id}>
        <div className="row desk-lesson-line">
          <a className="desk-row" href={'#lesson/' + item.id}>
            <time dateTime={item.start}>
              {sameDay ? when.slice(11) : shortDate(when.slice(0, 10), current)}
              <small>{sameDay ? item.duration + ' мин' : when.slice(11)}</small>
            </time>
            <span className="desk-row-copy">
              <strong>{item.title || 'Без темы'}</strong>
              <small className="desk-detail">
                {roster && <StudentName lesson={item} roster={roster} zone={zone} />}
                <span className="desk-status" data-status={item.status}>
                  {statusName(item.status)}
                </span>
                {'published' in item && !item.published && <span>Скрыто</span>}
              </small>
            </span>
            {!edit && <ChevronRight size={17} />}
          </a>
          {edit && (
            <div className="quick-lesson-actions">
              <button
                className="quiet"
                type="button"
                aria-expanded={expanded}
                aria-controls={expanded ? 'meeting-edit-' + item.id : undefined}
                aria-label={
                  (expanded ? 'Свернуть' : 'Изменить занятие') + ' · ' + (item.title || 'Без темы')
                }
                onClick={() => toggle(item.id)}
              >
                {expanded ? <X size={17} /> : <Pencil size={16} />}
              </button>
              {!expanded && <MoveToTrash lesson={edit} compact />}
            </div>
          )}
        </div>
      </div>
    );
  });
  return (
    <>
      {rows}
      {selected && 'published' in selected && (
        <div className="stack" key={selected.id} ref={editor} id={'meeting-edit-' + selected.id}>
          <div className="inline between">
            <h3>{selected.title || 'Без темы'}</h3>
            <button type="button" className="link" onClick={() => toggle(selected.id)}>
              Закрыть
            </button>
          </div>
          <EditLesson lesson={selected} others={[]} zone={zone} />
        </div>
      )}
    </>
  );
}
