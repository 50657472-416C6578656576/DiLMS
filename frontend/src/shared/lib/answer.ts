import type { Read } from '../api/client';

type Assignment = Read<'/api/v2/assignments/{assignment_id}'>;
type Answer = NonNullable<Assignment['draft']>;
type Question = Pick<Assignment, 'options'>;

export function display(answer: Answer | null, question: Question) {
  if (!answer) return 'Нет ответа';
  const option = (id: number) => question.options.find((row) => row.id === id)?.text ?? '—';
  switch (answer.type) {
    case 'text':
      return answer.value || 'Пустой ответ';
    case 'choice':
      return answer.value ? option(answer.value) : 'Пустой ответ';
    case 'order':
    case 'multi':
      return answer.value.map(option).join(answer.type === 'multi' ? ', ' : ' ') || 'Пустой ответ';
    case 'listening':
      return question.options
        .map(({ id, text }) => text + ' — ' + (answer.value.find((row) => row.id === id)?.text || '—'))
        .join('\n');
    case 'match':
      return question.options
        .filter((item) => item.side === 'left')
        .map(({ id, text }) => {
          const pair = answer.value.find((item) => item.left === id);
          return text + ' — ' + (pair ? option(pair.right) : '—');
        })
        .join('\n');
    case 'voice':
      return 'Голосовой ответ';
    default:
      answer satisfies never;
      return 'Обновите приложение для этого типа ответа.';
  }
}
