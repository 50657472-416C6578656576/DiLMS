import { useState } from 'react';
import { Note } from '../../../shared/ui';
import './selection.css';

export function splitLines(text: string) {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

export function ChoiceOptions({
  multiple,
  options,
  answers,
}: {
  multiple: boolean;
  options: string[];
  answers: (number | string)[];
}) {
  const [text, setText] = useState(options.join('\n'));
  const [selected, setSelected] = useState(() => answers.filter((id) => typeof id === 'number'));
  const lines = splitLines(text);
  const checked = multiple || selected.length === 1 ? selected : [];
  const invalid = lines.length < 2 || lines.length > 100;
  const countHint = 'Введите от 2 до 100 вариантов.';

  function update(next: string) {
    const nextLines = splitLines(next);
    // IDs in the request are 1-based positions. Keep the answer only when the text
    // identifies the same option unambiguously on both sides of the edit.
    setSelected(
      checked.flatMap((id) => {
        const answer = lines[id - 1];
        if (!answer || lines.indexOf(answer) !== lines.lastIndexOf(answer)) return [];
        const index = nextLines.indexOf(answer);
        return index >= 0 && index === nextLines.lastIndexOf(answer) ? [index + 1] : [];
      }),
    );
    setText(next);
  }

  return (
    <>
      <Note
        name="options"
        label="Варианты по одному на строку"
        placeholder={'opens\nopen\nopened'}
        value={text}
        onChange={(event) => update(event.target.value)}
        ref={(input) => input?.setCustomValidity(invalid ? countHint : '')}
        required
      />
      {invalid ? (
        <small>{countHint}</small>
      ) : (
        <fieldset className="content-selection">
          <legend>{multiple ? 'Правильные ответы' : 'Правильный ответ'}</legend>
          {lines.map((option, index) => {
            const id = index + 1;
            return (
              <label key={id}>
                <input
                  type={multiple ? 'checkbox' : 'radio'}
                  name="key"
                  value={id}
                  checked={checked.includes(id)}
                  required={index === 0 && !checked.length}
                  onChange={(event) =>
                    setSelected(
                      !multiple
                        ? [id]
                        : event.target.checked
                          ? [...checked, id]
                          : checked.filter((n) => n !== id),
                    )
                  }
                />
                {option}
              </label>
            );
          })}
        </fieldset>
      )}
    </>
  );
}
