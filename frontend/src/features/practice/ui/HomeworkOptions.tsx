import { useRef, useState } from 'react';
import { Field } from '../../../shared/ui';
import type { Assignment } from '../api';

export function HomeworkOptions({ work, priority }: { work?: Assignment; priority: number | null }) {
  const date = useRef<HTMLInputElement>(null);
  const [hasDate, setHasDate] = useState(!!work?.due);
  const [originalPriority] = useState(priority);
  const replacing = priority !== null && priority !== work?.id;
  function clearDeadline() {
    const input = date.current;
    if (!input) return;
    // Let Form track this change just like typing a date, including its conflict and leave guards.
    input.valueAsDate = null;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
  }
  return (
    <>
      <div className="inline">
        <Field
          ref={date}
          name="due"
          type="date"
          label={work ? 'Срок' : 'Срок сдачи'}
          defaultValue={work?.due ?? ''}
          onChange={(event) => setHasDate(!!event.currentTarget.value)}
        />
        {hasDate ? (
          <button type="button" className="quiet" onClick={clearDeadline}>
            Убрать срок
          </button>
        ) : (
          <small>Без срока</small>
        )}
      </div>
      <label>
        <input type="checkbox" name="priority" defaultChecked={work?.priority} />
        {replacing
          ? 'Сделать главным вместо предыдущего задания'
          : work
            ? 'Главное задание урока'
            : 'Главное задание'}
      </label>
      {originalPriority !== priority && (
        <small role="status">Главное задание изменилось. Загрузите данные и проверьте приоритет.</small>
      )}
    </>
  );
}
