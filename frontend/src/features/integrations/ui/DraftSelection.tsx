import { dateOnly } from '../../../shared/lib/time';
import { tr } from '../../../shared/i18n';
import { useState } from 'react';
import { type Read } from '../../../shared/api/client';
import { Field, kindName, value } from '../../../shared/ui';

type Draft = Read<'/api/v2/drafts'>['items'][number];

export function confirmDraft(data: FormData, destination: string, total: number) {
  const count = data.getAll('index').length;
  const due = value(data, 'due');
  const action =
    data.get('mode') === 'homework'
      ? tr('Выдать на дом? Ученик сразу увидит задания. ') +
        (due ? tr('Срок — ') + dateOnly(due) + '.' : tr('Без срока.'))
      : tr('Добавить скрытые блоки? Ученик их пока не увидит.');
  const remainder =
    count < total ? tr(' Остальные блоки не добавятся. Предложение исчезнет из очереди.') : '';
  return action + '\n' + destination + tr('. Выбрано ') + count + tr(' из ') + total + '.' + remainder;
}

export function DraftSelection({
  item,
  published,
}: {
  item: Pick<Draft, 'blocks' | 'mode' | 'due'>;
  published?: boolean;
}) {
  const editable = published !== undefined;
  const [homework, setHomework] = useState(item.mode === 'homework');
  const [due, setDue] = useState(item.due ?? '');
  const [selected, setSelected] = useState<number[]>([]);
  const eligible = item.blocks.flatMap((block, i) => (homework && block.kind === 'text' ? [] : [i]));
  const count = eligible.filter((index) => selected.includes(index)).length;
  const all = !!count && count === eligible.length;
  const issue = !published
    ? tr('Чтобы выдать задания на дом, сначала опубликуйте урок.')
    : !eligible.length
      ? tr('Текст можно добавить только в урок. Выберите скрытые блоки.')
      : '';
  return (
    <>
      {editable && (
        <label>
          {tr('Назначение')}
          <select
            name="mode"
            value={homework ? 'homework' : 'lesson'}
            ref={(select) => select?.setCustomValidity(homework ? issue : '')}
            onChange={(event) => setHomework(event.target.value === 'homework')}
          >
            <option value="lesson">{tr('Скрытые блоки урока')}</option>
            <option value="homework">{tr('Выдать на дом')}</option>
          </select>
        </label>
      )}
      {editable && homework && (
        <>
          <p className={issue ? 'problem' : 'hint'} role="status">
            {issue || tr('Ученик увидит задания сразу после подтверждения.')}
          </p>
          <Field
            label={tr('Срок домашней работы')}
            name="due"
            type="date"
            value={due}
            onChange={(event) => setDue(event.target.value)}
          />
        </>
      )}
      <fieldset className="stack draft-blocks">
        <legend>
          {editable
            ? tr('Выберите задания · {0} из {1}', count, item.blocks.length)
            : tr('Блоков · {0}', item.blocks.length)}
        </legend>
        {editable && item.blocks.length > 1 && (
          <label>
            <input
              type="checkbox"
              checked={all}
              disabled={!eligible.length}
              onChange={(event) => setSelected(event.target.checked ? eligible : [])}
            />
            {all ? tr('Снять выбор') : tr('Выбрать всё')}
          </label>
        )}
        {item.blocks.map((block, i) => {
          const allowed = eligible.includes(i);
          const title = (
            <strong>
              {i + 1} · {kindName(block.kind)}
            </strong>
          );
          return (
            <div className="stack draft-block" key={i}>
              {editable ? (
                <label>
                  <input
                    type="checkbox"
                    name="index"
                    value={i}
                    checked={allowed && selected.includes(i)}
                    disabled={!allowed}
                    required={i === eligible[0] && !count}
                    onChange={(event) =>
                      setSelected(
                        event.target.checked ? [...selected, i] : selected.filter((n) => n !== i),
                      )
                    }
                  />
                  <span>
                    {title}
                    {!allowed && tr(' · Только для урока')}
                    <span className="draft-question">{block.prompt}</span>
                  </span>
                </label>
              ) : (
                <>
                  {title}
                  <p className="draft-question">{block.prompt}</p>
                </>
              )}
              {block.choices?.length ? (
                <ul>
                  {block.choices.map((choice) => (
                    <li key={choice}>{choice}</li>
                  ))}
                </ul>
              ) : null}
              {block.accepted?.length ? (
                <p>
                  {tr('Ключ · ')}
                  {block.accepted.join(' · ')}
                </p>
              ) : null}
              {block.hint && (
                <p>
                  {tr('Подсказка · ')}
                  {block.hint}
                </p>
              )}
            </div>
          );
        })}
      </fieldset>
    </>
  );
}
