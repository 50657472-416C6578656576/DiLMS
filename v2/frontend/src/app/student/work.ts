import { currentStep, editable, type Assignment } from '../../features/practice';

export function isActiveWork(item: Assignment): boolean {
  return (
    item.mode === 'homework' &&
    !item.retired &&
    item.lesson_id !== null &&
    (editable(item.status) || !!currentStep(item))
  );
}

export function activeWorks(items: Assignment[]) {
  return items
    .filter(isActiveWork)
    .sort(
      (a, b) =>
        Number(b.priority) - Number(a.priority) ||
        (a.due ?? '9999').localeCompare(b.due ?? '9999') ||
        a.id - b.id,
    );
}

export function workLink(item: Assignment) {
  const page = item.mode === 'homework' ? '#work/' : '#lesson/';
  return page + item.lesson_id + '/' + item.block_id;
}

export function shortDate(day: string, today: string) {
  if (day === today) return 'Сегодня';
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'short',
    ...(day.slice(0, 4) !== today.slice(0, 4) ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  }).format(new Date(day));
}

export function deadline(due: string, today: string, active: boolean) {
  if (due === today) return active ? 'Сдать сегодня' : 'Срок сегодня';
  return (active && due < today ? 'Срок прошёл · ' : 'До ') + shortDate(due, today);
}
