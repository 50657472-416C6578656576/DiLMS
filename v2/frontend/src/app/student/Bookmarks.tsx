import { BookMarked, CalendarDays } from 'lucide-react';
import { Bookmarks } from '../../features/progress';
import { Empty } from '../../shared/ui';

export default function StudentBookmarks({ studentId }: { studentId: number }) {
  return (
    <main className="stack reading">
      <a href="#today">← Сегодня</a>
      <h1>На потом</h1>
      <p>Закладки видите только вы, пока не предложите обсудить их с преподавателем.</p>
      {studentId ? <Bookmarks student_id={studentId} /> : <Empty>Профиль ученика недоступен.</Empty>}
      <p>Чтобы сохранить слово или фрагмент урока, нажмите «В закладки».</p>
      <div className="inline">
        <a className="button quiet" href="#words">
          <BookMarked size={17} /> Словарь
        </a>
        <a className="button quiet" href="#calendar">
          <CalendarDays size={17} /> Уроки
        </a>
      </div>
    </main>
  );
}
