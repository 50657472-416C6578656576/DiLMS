import { tr } from '../../shared/i18n';
import { ArrowRight, Bookmark, ChevronRight, GraduationCap, LockKeyhole, Star } from 'lucide-react';
import { assignment, currentStep, display, type Assignment } from '../../features/practice';
import { api, read } from '../../shared/api/client';
import { useAccount, useRead } from '../../shared/api/queries';
import { today } from '../../shared/lib/time';
import { Remote, statusName } from '../../shared/ui';
import { deadline, isActiveWork, workLink } from './work';
import './student.css';

export function LearningLinks({ practice = false }: { practice?: boolean }) {
  return (
    <div className="inline pupil-links">
      {practice && (
        <a className="button quiet" href="#practice">
          <GraduationCap size={18} />
          {tr(' Практика')}
        </a>
      )}
      <a className="button quiet" href="#bookmarks">
        <Bookmark size={17} />
        {tr(' На потом')}
      </a>
    </div>
  );
}

function WordShortcut({ id }: { id: number }) {
  const words = useRead(
    ['word-shortcut', id],
    async (signal) => {
      const page = await read(
        api.GET('/api/v2/students/{student_id}/vocabulary', {
          signal,
          params: { path: { student_id: id }, query: { limit: 1 } },
        }),
      );
      return page.items.length > 0;
    },
    30_000,
  );
  return (
    <Remote query={words}>
      {(available) =>
        available && (
          <a className="pupil-shortcut" href="#quick">
            {tr('У меня пять минут · повторить слова ')}
            <ArrowRight size={16} />
          </a>
        )
      }
    </Remote>
  );
}

export function ShortSession({ id, active }: { id: number; active: Assignment[] }) {
  const first = active[0];
  return first?.priority ? (
    <a className="pupil-shortcut" href={workLink(first)}>
      {tr('У меня пять минут · главное задание ')}
      <ArrowRight size={16} />
    </a>
  ) : (
    <WordShortcut id={id} />
  );
}

function WorkRow({ item, lesson, day }: { item: Assignment; lesson: string; day: string }) {
  const step = currentStep(item);
  const active = isActiveWork(item);
  const question = step ?? item;
  const saved = active && question.draft && !question.draft_cleared;
  const feedback = item.attempts[0]?.feedback
    .filter((entry) => entry.body.trim())
    .sort((a, b) => b.id - a.id)[0];
  const context = [item.mode === 'classwork' && tr('На уроке'), lesson, item.skill]
    .filter(Boolean)
    .join(' · ');
  return (
    <a className="row pupil-row" href={workLink(item)}>
      <div className="pupil-copy">
        {(item.priority || context) && (
          <small className="pupil-context">
            {item.priority && (
              <b>
                <Star size={14} />
                {tr(' Главное')}
              </b>
            )}
            {context}
          </small>
        )}
        <strong className="pupil-clamp">{question.prompt}</strong>
        {feedback && (
          <small className="pupil-clamp">
            {tr('Отзыв преподавателя · ')}
            {feedback.body}
          </small>
        )}
        {saved && (
          <small className="pupil-draft">
            <LockKeyhole size={14} aria-label={tr('Личный черновик')} />
            <span className="pupil-clamp">
              {tr('Сохранено · ')}
              {display(question.draft, question)}
            </span>
          </small>
        )}
        <div className="inline pupil-meta">
          <small className="pupil-status" data-status={step ? 'practice' : item.status}>
            {step
              ? tr('Закрепление · шаг ') + step.step
              : item.status === 'draft'
                ? tr('В работе')
                : statusName(item.status)}
          </small>
          {item.due && (
            <time dateTime={item.due} className={active && item.due < day ? 'pupil-late' : undefined}>
              {deadline(item.due, day, active)}
            </time>
          )}
          {saved && <b>{tr('Продолжить')}</b>}
        </div>
      </div>
      <ChevronRight size={17} />
    </a>
  );
}

// The list projection omits private drafts. Only the next task needs a separate read.
function NextWork({ id, lesson, day }: { id: number; lesson: string; day: string }) {
  const query = useRead(['assignment', id], (signal) => assignment(id, signal), 30_000);
  return (
    <Remote query={query}>
      {(item) => isActiveWork(item) && <WorkRow item={item} lesson={lesson} day={day} />}
    </Remote>
  );
}

export function WorkList({
  items,
  titles,
  nextId,
}: {
  items: Assignment[];
  titles: Map<number, string>;
  nextId: number | undefined;
}) {
  const day = today(useAccount().timezone);
  return (
    <>
      {items.map((item) => {
        const lesson = titles.get(item.lesson_id ?? 0) ?? '';
        return item.id === nextId ? (
          <NextWork key={item.id} id={item.id} lesson={lesson} day={day} />
        ) : (
          <WorkRow key={item.id} item={item} lesson={lesson} day={day} />
        );
      })}
    </>
  );
}
