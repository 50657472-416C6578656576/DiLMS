import type { Read } from '../../../shared/api/client';
import { display } from '../../../shared/lib/answer';
import { Assets } from '../../../shared/ui/Assets';

type Attempt = Read<'/api/v2/assignments/{assignment_id}/attempts'>['items'][number];
export type Submission = Read<'/api/v2/students/{student_id}/progress/attempts'>['items'][number];
type Comparison = Read<'/api/v2/students/{student_id}/progress'>['comparisons'][number];

export function outcome(value: boolean | null) {
  return value === null ? 'ручная проверка' : value ? 'верно' : 'с ошибкой';
}

export function ComparisonResult({ pair }: { pair: Comparison }) {
  return (
    <span>
      Раньше — {outcome(pair.before_correct)}. Позже — {outcome(pair.after_correct)}.
    </span>
  );
}

function answerText(item: Attempt | Submission) {
  const { answer, assets } = item;
  const question = 'question' in item ? item.question : item;
  if (answer.type === 'text' && !answer.value.trim() && assets.length) return 'Ответ во вложениях';
  return question || answer.type === 'text' || answer.type === 'voice'
    ? display(answer, question ?? { options: [] })
    : 'Варианты ответа недоступны.';
}

export function AttemptAnswer({ item }: { item: Attempt | Submission }) {
  return (
    <>
      <p className="answer" dir="auto">
        {answerText(item)}
      </p>
      <Assets items={item.assets} />
    </>
  );
}
