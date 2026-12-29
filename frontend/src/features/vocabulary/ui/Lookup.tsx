import { tr } from '../../../shared/i18n';
import type { RefObject } from 'react';
import { WordGuide } from './WordGuide';

type Props = {
  term: string;
  translation: RefObject<HTMLInputElement | null>;
};

export function TranslationSuggestion({ term, translation }: Props) {
  function choose(text: string) {
    const input = translation.current;
    if (!input || input.matches(':disabled')) return '';
    const word = input.form?.elements.namedItem('term');
    if (!(word instanceof HTMLInputElement) || word.value.trim() !== term.trim())
      return tr('Слово изменилось. Проверьте его и повторите поиск.');
    input.focus();
    if (input.value.trim() && input.value.trim() !== text)
      return tr('Уже есть свой перевод. Очистите поле, чтобы подставить другой.');
    if (!input.value.trim()) {
      // Treat the suggestion like a typed edit, including the unsaved-changes guard.
      input.setRangeText(text, 0, input.value.length, 'end');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    return '';
  }

  return <WordGuide term={term} onTranslation={choose} />;
}
