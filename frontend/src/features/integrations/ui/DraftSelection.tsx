import { useState } from 'react';
import { type Read } from '../../../shared/api/client';
import { Field, kindName, value } from '../../../shared/ui';

type Draft = Read<'/api/v2/drafts'>['items'][number];

export function confirmDraft(data: FormData, destination: string, total: number) {
  const count = data.getAll('index').length;
  const due = value(data, 'due');
  const action =
    data.get('mode') === 'homework'
      ? 'Выдать на дом? Ученик сразу увидит задания. ' +
        (due ? 'Срок — ' + due.split('-').reverse().join('.') + '.' : 'Без срока.')
      : 'Добавить скрытые блоки? Ученик их пока не увидит.';
  const remainder =
    count < total ? ' Остальные блоки не добавятся. Предложение исчезнет из очереди.' : '';
  return action + '\n' + destination + '. Выбрано ' + count + ' из ' + total + '.' + remainder;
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
    ? 'Чтобы выдать задания на дом, сначала опубликуйте урок.'
    : !eligible.length
      ? 'Текст можно добавить только в урок. Выберите скрытые блоки.'
      : '';
  return (
    <>
      {editable && (
        <label>
          Назначение
          <select
            name="mode"
            value={homework ? 'homework' : 'lesson'}
            ref={(select) => select?.setCustomValidity(homework ? issue : '')}
            onChange={(event) => setHomework(event.target.value === 'homework')}
          >
            <option value="lesson">Скрытые блоки урока</option>
            <option value="homework">Выдать на дом</option>
          </select>
        </label>
      )}
      {editable && homework && (
        <>
          <p className={issue ? 'problem' : 'hint'} role="status">
            {issue || 'Ученик увидит задания сразу после подтверждения.'}
          </p>
          <Field
            label="Срок домашней работы"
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
            ? `Выберите задания · ${count} из ${item.blocks.length}`
            : `Блоков · ${item.blocks.length}`}
        </legend>
        {editable && item.blocks.length > 1 && (
          <label>
            <input
              type="checkbox"
              checked={all}
              disabled={!eligible.length}
              onChange={(event) => setSelected(event.target.checked ? eligible : [])}
            />
            {all ? 'Снять выбор' : 'Выбрать всё'}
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
                    {!allowed && ' · Только для урока'}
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
              {block.accepted?.length ? <p>Ключ · {block.accepted.join(' · ')}</p> : null}
              {block.hint && <p>Подсказка · {block.hint}</p>}
            </div>
          );
        })}
      </fieldset>
    </>
  );
}
