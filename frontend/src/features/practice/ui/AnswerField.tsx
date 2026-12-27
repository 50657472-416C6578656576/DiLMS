import { ArrowDown, ArrowUp } from 'lucide-react';
import type { Answer, Question } from '../api';

function unsupported(answer: never) {
  void answer;
  return 'Обновите приложение для этого типа ответа.';
}
export function display(answer: Answer | null, question: Question) {
  if (!answer) return 'Нет ответа';
  const option = (id: number) => question.options.find((row) => row.id === id)?.text ?? '—';
  switch (answer.type) {
    case 'text':
      return answer.value || 'Пустой ответ';
    case 'choice':
      return option(answer.value);
    case 'order':
    case 'multi':
      return answer.value.map(option).join(answer.type === 'multi' ? ', ' : ' ');
    case 'listening':
      return answer.value.map((row) => option(row.id) + ' — ' + row.text).join('\n');
    case 'match':
      return answer.value.map((pair) => option(pair.left) + ' — ' + option(pair.right)).join('\n');
    case 'voice':
      return 'Голосовой ответ';
    default:
      return unsupported(answer);
  }
}
export function AnswerField({
  question,
  answer,
  edit,
  compose,
}: {
  question: Question;
  answer: Answer;
  edit: (value: Answer, immediate?: boolean) => void;
  compose?: (active: boolean) => void;
}) {
  const composition = {
    onCompositionStart: () => compose?.(true),
    onCompositionEnd: () => compose?.(false),
  };
  const options = question.options;
  switch (answer.type) {
    case 'text':
      return (
        <label>
          Ваш ответ
          <textarea
            rows={question.kind === 'open' ? 4 : 2}
            value={answer.value}
            onChange={(event) => edit({ type: 'text', value: event.target.value })}
            {...composition}
          />
        </label>
      );
    case 'choice':
      return (
        <div className="stack options">
          {options.map((option) => (
            <label key={option.id}>
              <input
                type="radio"
                checked={answer.value === option.id}
                onChange={() => edit({ type: 'choice', value: option.id }, true)}
              />
              {option.text}
            </label>
          ))}
        </div>
      );
    case 'multi':
      return (
        <div className="stack options">
          {options.map((option) => (
            <label key={option.id}>
              <input
                type="checkbox"
                checked={answer.value.includes(option.id)}
                onChange={(event) =>
                  edit(
                    {
                      type: 'multi',
                      value: event.target.checked
                        ? [...answer.value, option.id]
                        : answer.value.filter((id) => id !== option.id),
                    },
                    true,
                  )
                }
              />
              {option.text}
            </label>
          ))}
        </div>
      );
    case 'order': {
      const missing = options.filter((option) => !answer.value.includes(option.id));
      const move = (index: number, delta: number) => {
        const ids = [...answer.value];
        const [id] = ids.splice(index, 1);
        if (id !== undefined) {
          ids.splice(index + delta, 0, id);
          edit({ type: 'order', value: ids }, true);
        }
      };
      return (
        <>
          <ol className="order">
            {answer.value.map((id, index) => (
              <li className="row" key={id}>
                <span>{options.find((item) => item.id === id)?.text}</span>
                <div className="inline">
                  <button
                    type="button"
                    className="quiet"
                    aria-label="Выше"
                    disabled={!index}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUp size={16} />
                  </button>
                  <button
                    type="button"
                    className="quiet"
                    aria-label="Ниже"
                    disabled={index === answer.value.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDown size={16} />
                  </button>
                </div>
              </li>
            ))}
          </ol>
          {missing.length > 0 && (
            <div className="stack">
              <small>Добавьте оставшиеся слова, затем расставьте их по порядку.</small>
              <div className="inline">
                {missing.map((option) => (
                  <button
                    className="quiet"
                    type="button"
                    key={option.id}
                    aria-label={'Добавить «' + option.text + '»'}
                    onClick={() => edit({ type: 'order', value: [...answer.value, option.id] }, true)}
                  >
                    + {option.text}
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      );
    }
    case 'match':
      return (
        <>
          {options
            .filter((item) => item.side === 'left')
            .map(({ id: left, text }) => (
              <label key={left}>
                {text}
                <select
                  value={answer.value.find((pair) => pair.left === left)?.right ?? ''}
                  onChange={(event) => {
                    const right = Number(event.target.value);
                    const rest = answer.value.filter(
                      (pair) => pair.left !== left && pair.right !== right,
                    );
                    edit({ type: 'match', value: right ? [...rest, { left, right }] : rest }, true);
                  }}
                >
                  <option value="">Выберите пару</option>
                  {options
                    .filter((item) => item.side === 'right')
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.text}
                      </option>
                    ))}
                </select>
              </label>
            ))}
        </>
      );
    case 'listening':
      return (
        <>
          {options.map(({ id, text: prompt }) => (
            <label key={id}>
              {prompt}
              <input
                {...composition}
                value={answer.value.find((row) => row.id === id)?.text ?? ''}
                onChange={(event) => {
                  const text = event.target.value;
                  const rest = answer.value.filter((row) => row.id !== id);
                  edit({ type: 'listening', value: text ? [...rest, { id, text }] : rest });
                }}
              />
            </label>
          ))}
        </>
      );
    case 'voice':
      return null;
    default:
      return <p role="alert">{unsupported(answer)}</p>;
  }
}
