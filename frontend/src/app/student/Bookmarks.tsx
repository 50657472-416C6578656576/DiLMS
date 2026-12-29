import { tr } from '../../shared/i18n';
import { ArrowLeft, BookMarked, CalendarDays } from 'lucide-react';
import { Bookmarks } from '../../features/progress';
import { Empty } from '../../shared/ui';
import './student.css';

export default function StudentBookmarks({ studentId }: { studentId: number }) {
  return (
    <main className="stack reading">
      <a className="pupil-more" href="#works">
        <ArrowLeft size={17} aria-hidden />
        {tr(' Мои работы')}
      </a>
      <div>
        <h1>{tr('На потом')}</h1>
        <p>{tr('Закладки видите только вы, пока не предложите обсудить их с преподавателем.')}</p>
      </div>
      {studentId ? (
        <>
          <Bookmarks student_id={studentId} />
          <div className="inline">
            <a className="button quiet" href="#words">
              <BookMarked size={17} aria-hidden />
              {tr(' Словарь')}
            </a>
            <a className="button quiet" href="#calendar">
              <CalendarDays size={17} aria-hidden />
              {tr(' Уроки')}
            </a>
          </div>
        </>
      ) : (
        <Empty>{tr('Профиль ученика недоступен.')}</Empty>
      )}
    </main>
  );
}
