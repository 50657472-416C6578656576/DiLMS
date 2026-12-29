import { tr } from '../i18n';
import type { TemplateBlock } from '../api/library';
import { kindName } from './text';

export function TemplatePreview({ block }: { block: TemplateBlock }) {
  const options = block.options ?? [];
  const left = options.filter((option) => option.side === 'left');
  const keys = (block.answer_key ?? []).map((key, index) => {
    const text = options.find((o) => o.id === key)?.text ?? String(key);
    return block.kind === 'match' ? left[index]?.text + ' → ' + text : text;
  });
  return (
    <div className="stack">
      <small>
        {kindName(block.kind)}
        {block.minutes > 0 && ' · ' + block.minutes + tr(' мин')}
        {block.skill && ' · ' + block.skill}
      </small>
      <p className="answer">{block.prompt}</p>
      {!!options.length && (
        <ol>
          {options.map((option) => (
            <li key={option.id}>{option.text}</li>
          ))}
        </ol>
      )}
      {!!keys.length && (
        <small>
          {tr('Ключ · ')}
          {keys.join(' · ')}
        </small>
      )}
      {block.hint && (
        <small>
          {tr('Подсказка · ')}
          {block.hint}
        </small>
      )}
    </div>
  );
}
