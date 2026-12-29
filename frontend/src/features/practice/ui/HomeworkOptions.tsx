import { locale, tr } from '../../../shared/i18n';
import { useRef, useState, type ComponentProps } from 'react';
import { api } from '../../../shared/api/client';
import { Field, Form, value } from '../../../shared/ui';
import type { Assignment } from '../api';

export function HomeworkForm({
  title,
  onDirtyChange,
  ...props
}: ComponentProps<typeof Form> & { title: string }) {
  const summary = useRef<HTMLElement>(null);
  const [reset, setReset] = useState(0);
  const [dirty, setDirty] = useState(false);
  function change(next: boolean) {
    setDirty(next);
    onDirtyChange?.(next);
  }
  function cancel() {
    change(false);
    setReset((n) => n + 1);
    const details = summary.current?.closest('details');
    if (details) details.open = false;
    summary.current?.focus();
  }
  return (
    <details>
      <summary ref={summary}>{title}</summary>
      <Form
        {...props}
        key={reset}
        onDirtyChange={change}
        actions={
          (!props.showOnEdit || dirty) && (
            <button type="button" className="quiet" onClick={cancel}>
              {tr('Отмена')}
            </button>
          )
        }
      />
    </details>
  );
}

export function HomeworkSettings({ work, priority }: { work: Assignment; priority: number | null }) {
  const [original, setOriginal] = useState({ due: work.due, selected: work.priority, priority });
  return (
    <HomeworkForm
      title={tr('Срок и приоритет')}
      showOnEdit
      version={[work.version, priority].join('/')}
      onDirtyChange={(dirty) => {
        if (dirty) setOriginal({ due: work.due, selected: work.priority, priority });
      }}
      compare={
        <>
          {original.priority !== priority && (
            <p>{tr('Главное задание изменилось. Проверьте приоритет.')}</p>
          )}
          <p>
            {tr('Сейчас на сервере ·')}{' '}
            {work.due
              ? tr('до ') + new Date(work.due).toLocaleDateString(locale, { timeZone: 'UTC' })
              : tr('без срока')}{' '}
            · {work.priority ? tr('главное задание') : tr('обычное задание')}
          </p>
        </>
      }
      run={(form) => {
        const due = value(form, 'due') || null;
        const selected = form.has('priority');
        // Keeping an edited date must not undo a concurrent priority change, or vice versa.
        return api.PATCH('/api/v2/assignments/{assignment_id}', {
          params: { path: { assignment_id: work.id } },
          body: {
            expected_version: work.version,
            ...(due !== original.due ? { due } : {}),
            ...(selected !== original.selected
              ? { priority: selected, previous_priority: priority }
              : {}),
          },
        });
      }}
    >
      <HomeworkOptions work={work} priority={priority} />
    </HomeworkForm>
  );
}

export function HomeworkOptions({ work, priority }: { work?: Assignment; priority: number | null }) {
  const date = useRef<HTMLInputElement>(null);
  const [hasDate, setHasDate] = useState(!!work?.due);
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
          label={work ? tr('Срок') : tr('Срок сдачи')}
          defaultValue={work?.due ?? ''}
          onChange={(event) => setHasDate(!!event.currentTarget.value)}
        />
        {hasDate ? (
          <button type="button" className="quiet" onClick={clearDeadline}>
            {tr('Убрать срок')}
          </button>
        ) : (
          <small>{tr('Без срока')}</small>
        )}
      </div>
      <label>
        <input type="checkbox" name="priority" defaultChecked={work?.priority} />
        {replacing
          ? tr('Сделать главным вместо предыдущего задания')
          : work
            ? tr('Главное задание урока')
            : tr('Главное задание')}
      </label>
    </>
  );
}
