import { useState } from 'react';
import { type Read } from '../../../shared/api/client';
import { Field, value } from '../../../shared/ui';

type Draft = Read<'/api/v2/drafts'>['items'][number];

export function confirmDraft(data: FormData, title: string, total: number) {
  const count = data.getAll('index').length;
  const due = value(data, 'due');
  const action =
    data.get('mode') === 'homework'
      ? 'Выдать на дом? Ученик сразу увидит задания. ' +
        (due ? 'Срок — ' + due.split('-').reverse().join('.') + '.' : 'Без срока.')
      : 'Добавить скрытые блоки? Ученик их пока не увидит.';
  const remainder =
    count < total ? ' Остальные блоки не добавятся. Предложение исчезнет из очереди.' : '';
  return action + '\nУрок «' + title + '». Выбрано ' + count + ' из ' + total + '.' + remainder;
}

export function DraftSelection({
  item,
  published,
}: {
  item: Pick<Draft, 'blocks' | 'mode' | 'due'>;
  published: boolean;
}) {
  const [homework, setHomework] = useState(item.mode === 'homework');
  const [selected, setSelected] = useState<number[]>([]);
  return (
    <>
      <fieldset className="stack">
        <legend>
          Выберите задания · {selected.length} из {item.blocks.length}
        </legend>
        {item.blocks.map((block, i) => (
          <label key={i}>
            <input
              type="checkbox"
              name="index"
              value={i}
              checked={selected.includes(i)}
              required={i === 0 && !selected.length}
              onChange={(event) =>
                setSelected(event.target.checked ? [...selected, i] : selected.filter((n) => n !== i))
              }
            />
            {i + 1}. {block.prompt.slice(0, 90)}
          </label>
        ))}
      </fieldset>
      <label>
        Назначение
        <select
          name="mode"
          value={homework ? 'homework' : 'lesson'}
          ref={(select) =>
            select?.setCustomValidity(
              homework && !published ? 'Сначала опубликуйте урок или выберите скрытые блоки.' : '',
            )
          }
          onChange={(event) => setHomework(event.target.value === 'homework')}
        >
          <option value="lesson">Скрытые блоки урока</option>
          <option value="homework">Выдать на дом</option>
        </select>
      </label>
      {homework && (
        <>
          <p className={published ? 'hint' : 'problem'} role="status">
            {published
              ? 'Ученик увидит задания сразу после подтверждения.'
              : 'Чтобы выдать задания на дом, сначала опубликуйте урок.'}
          </p>
          <Field label="Срок домашней работы" name="due" type="date" defaultValue={item.due ?? ''} />
        </>
      )}
    </>
  );
}
