import { tr } from '../../shared/i18n';
import { ChevronRight } from 'lucide-react';
import { useAccount } from '../../shared/api/queries';
import { today } from '../../shared/lib/time';
import { Empty, statusName } from '../../shared/ui';
import type { ReviewItem } from './queue';
import { shortDate } from './dates';
import './teacher.css';

function WorkRow({ item, showMode }: { item: ReviewItem; showMode: boolean }) {
  const current = today(useAccount().timezone);
  const { mode = 'homework', reinforcing } = item;
  const late =
    item.due &&
    item.due < current &&
    (reinforcing || ['draft', 'returned', 'incorrect'].includes(item.status));
  const target = mode === 'homework' ? '#work/' : '#lesson/';
  const content = (
    <span className="desk-row-copy">
      <small>
        {item.student_name}
        {item.lesson_title && ' · ' + item.lesson_title}
        {showMode && ' · ' + statusName(mode)}
        {item.priority && tr(' · Главное')}
        {item.skill && ' · ' + item.skill}
        {item.assisted && tr(' · С помощью')}
        {reinforcing && tr(' · Закрепление')}
        {item.warmup && tr(' · В разминке')}
      </small>
      <strong>{item.prompt || tr('Без названия')}</strong>
      <small className="desk-detail">
        <span className="desk-status" data-status={item.status}>
          {item.status === 'incorrect' ? tr('Есть ошибка') : statusName(item.status)}
        </span>
        {item.due && (
          <span className="desk-status" data-status={late ? 'incorrect' : undefined}>
            {late
              ? tr('Просрочено · ') + shortDate(item.due, current)
              : item.due === current
                ? tr('Срок сегодня')
                : tr('До ') + shortDate(item.due, current)}
          </span>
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

export function ReviewRows({
  items,
  empty,
  showMode = false,
}: {
  items: ReviewItem[];
  empty?: string | undefined;
  showMode?: boolean;
}) {
  return items.length ? (
    items.map((item) => <WorkRow item={item} showMode={showMode} key={item.id} />)
  ) : (
    <Empty>{empty ?? tr('Всё проверено. Здесь появятся новые ответы учеников.')}</Empty>
  );
}
