import { tr } from '../../../shared/i18n';
import { useId } from 'react';
import { ArrowLeft, ArrowLeftRight, RotateCcw } from 'lucide-react';
import type { Answer, Question } from '../api';
import './AnswerField.css';

function unsupported(answer: never) {
  void answer;
  return tr('Обновите приложение для этого типа ответа.');
}
export function answerReady(question: Question, answer: Answer, hasFiles = false): boolean {
  switch (answer.type) {
    case 'text':
      return !!answer.value.trim() || (question.kind === 'open' && hasFiles);
    case 'choice':
      return !!answer.value;
    case 'multi':
      return answer.value.length > 0;
    case 'order':
      return answer.value.length === question.options.length;
    case 'match':
      return answer.value.length === question.options.filter((item) => item.side === 'left').length;
    case 'listening':
      return (
        answer.value.length === question.options.length && answer.value.every((row) => !!row.text.trim())
      );
    case 'voice':
      return hasFiles;
  }
}
export { display } from '../../../shared/lib/answer';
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
  const group = useId();
  const composition = {
    onCompositionStart: () => compose?.(true),
    onCompositionEnd: () => compose?.(false),
  };
  const options = question.options;
  switch (answer.type) {
    case 'text': {
      const field = {
        ...composition,
        maxLength: 16000,
        value: answer.value,
        onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
          edit({ type: 'text', value: event.target.value }),
      };
      return (
        <label>
          {tr('Ваш ответ')}
          {question.kind === 'gap' ? (
            <input {...field} placeholder={tr('Введите пропущенное слово')} enterKeyHint="done" />
          ) : (
            <textarea
              {...field}
              rows={4}
              placeholder={
                question.kind === 'fix' ? tr('Напишите исправленное предложение') : tr('Напишите ответ')
              }
            />
          )}
        </label>
      );
    }
    case 'choice':
      return (
        <div className="stack options" role="radiogroup" aria-label={tr('Выберите один вариант')}>
          <small>{tr('Выберите один вариант')}</small>
          {options.map((option) => (
            <label key={option.id}>
              <input
                type="radio"
                name={group}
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
        <div className="stack options" role="group" aria-label={tr('Выберите все подходящие варианты')}>
          <small>{tr('Выберите все подходящие варианты')}</small>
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
      const set = (value: number[]) => edit({ type: 'order', value }, true);
      const swap = (index: number) => {
        const ids = [...answer.value];
        const adjacent = ids.splice(index - 1, 2).reverse();
        ids.splice(index - 1, 0, ...adjacent);
        set(ids);
      };
      const words = answer.value.map((id) => options.find((item) => item.id === id)?.text);
      return (
        <>
          <small>
            {tr(
              'Выбирайте слова по порядку. Нажмите на слово в ответе, чтобы вернуть его вниз. Стрелки меняют соседние слова местами.',
            )}
          </small>
          <ol
            data-empty={tr('Здесь появится ваш ответ')}
            className="answer-order"
            aria-label={tr('Составленный ответ')}
            aria-live="polite"
          >
            {answer.value.map((id, index) => (
              <li key={id}>
                {index > 0 && (
                  <button
                    type="button"
                    className="link"
                    aria-label={tr(
                      'Поменять местами {0} «{1}» и {2} «{3}»',
                      index,
                      words[index - 1],
                      index + 1,
                      words[index],
                    )}
                    disabled={words[index - 1] === words[index]}
                    onClick={() => swap(index)}
                  >
                    <ArrowLeftRight size={16} aria-hidden />
                  </button>
                )}
                <button
                  type="button"
                  className="quiet"
                  aria-label={tr('Убрать «{0}» из позиции {1}', words[index], index + 1)}
                  onClick={() => set(answer.value.filter((word) => word !== id))}
                >
                  {words[index]}
                </button>
              </li>
            ))}
          </ol>
          {missing.length > 0 && (
            <div className="inline" role="group" aria-label={tr('Оставшиеся слова')}>
              {missing.map((option) => (
                <button
                  className="quiet"
                  type="button"
                  key={option.id}
                  aria-label={tr('Добавить «{0}»', option.text)}
                  onClick={() => set([...answer.value, option.id])}
                >
                  + {option.text}
                </button>
              ))}
            </div>
          )}
          {answer.value.length > 0 && (
            <div className="inline">
              <button type="button" className="link" onClick={() => set(answer.value.slice(0, -1))}>
                <ArrowLeft size={16} aria-hidden />
                {tr(' Шаг назад')}
              </button>
              <button type="button" className="link" onClick={() => set([])}>
                <RotateCcw size={16} aria-hidden />
                {tr(' Сначала')}
              </button>
            </div>
          )}
        </>
      );
    }
    case 'match': {
      const variants = options.filter((item) => item.side === 'right');
      const changePair = (left: number, right: number) => {
        const pairs = new Map(answer.value.map((pair) => [pair.left, pair.right]));
        const previous = pairs.get(left);
        const occupied = answer.value.find((pair) => pair.right === right);
        if (occupied) {
          if (previous) pairs.set(occupied.left, previous);
          else pairs.delete(occupied.left);
        }
        if (right) pairs.set(left, right);
        else pairs.delete(left);
        edit({ type: 'match', value: Array.from(pairs, ([left, right]) => ({ left, right })) }, true);
      };
      return (
        <>
          <small>
            {tr('Подберите пару для каждой строки. Если вариант уже выбран, ответы поменяются местами.')}
          </small>
          <ol aria-label={tr('Варианты для пар')}>
            {variants.map((item) => (
              <li key={item.id}>{item.text}</li>
            ))}
          </ol>
          {options
            .filter((item) => item.side === 'left')
            .map(({ id: left, text }) => (
              <label key={left}>
                {text}
                <select
                  value={answer.value.find((pair) => pair.left === left)?.right ?? ''}
                  onChange={(event) => changePair(left, Number(event.target.value))}
                >
                  <option value="">{tr('Выберите пару')}</option>
                  {variants.map((item, index) => (
                    <option key={item.id} value={item.id}>
                      {index + 1} · {item.text}
                    </option>
                  ))}
                </select>
              </label>
            ))}
        </>
      );
    }
    case 'listening':
      return (
        <>
          <small>{tr('Ответьте на каждый вопрос')}</small>
          {options.map(({ id, text: prompt }) => (
            <label key={id}>
              {prompt}
              <input
                {...composition}
                placeholder={tr('Ваш ответ')}
                maxLength={2000}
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
