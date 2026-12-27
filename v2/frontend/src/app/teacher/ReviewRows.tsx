import { ChevronRight } from 'lucide-react';
import type { Assignment } from '../../features/practice';
import { useAccount } from '../../shared/api/queries';
import { today } from '../../shared/lib/time';
import { Empty, statusName } from '../../shared/ui';
import type { ReviewItem } from './queue';
import { shortDate } from './dates';
import './teacher.css';

export function WorkRow({ item }: { item: Assignment | ReviewItem }) {
  const current = today(useAccount().timezone);
  const mode = 'mode' in item ? item.mode : 'homework';
  const detail = 'student_name' in item ? item.student_name : statusName(mode);
  const target = mode === 'homework' ? '#work/' : '#lesson/';
  const content = (
    <span className="desk-row-copy">
      <small>
        {detail}
        {'lesson_title' in item && item.lesson_title && ' · ' + item.lesson_title}
        {'priority' in item && item.priority && ' · Главное'}
      </small>
      <strong>{item.prompt || 'Без названия'}</strong>
      <small className="desk-detail">
        <span className="desk-status" data-status={item.status}>
          {item.status === 'incorrect' ? 'Есть ошибка' : statusName(item.status)}
        </span>
        {item.due && (
          <span>{item.due === current ? 'Срок сегодня' : 'До ' + shortDate(item.due, current)}</span>
        )}
      </small>
    </span>
  );
  return item.lesson_id ? (
    <a className="row desk-row" href={target + item.lesson_id + '/' + item.block_id}>
      {content}
      <ChevronRight size={17} />
    </a>
  ) : (
    <div className="row">{content}</div>
  );
}

export function ReviewRows({ items }: { items: ReviewItem[] }) {
  return items.length ? (
    items.map((item) => <WorkRow item={item} key={item.id} />)
  ) : (
    <Empty>Всё проверено. Здесь появятся новые ответы учеников.</Empty>
  );
}
