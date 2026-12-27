import { useId, useRef, useState } from 'react';
import { api, read, type Body } from '../../../shared/api/client';
import { Empty, Field, Form, value } from '../../../shared/ui';

function fillEmpty(input: HTMLInputElement, text: string) {
  if (input.value.trim()) return;
  // Notify Form of this edit so leave protection and retry handling work as for typing.
  input.setRangeText(text, 0, input.value.length, 'end');
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

export function fillTranslation(add: HTMLDetailsElement | null, term: string, translation: string) {
  const word = add?.querySelector<HTMLInputElement>('input[name="term"]');
  const meaning = add?.querySelector<HTMLInputElement>('input[name="translation"]');
  if (!add || !word || !meaning) return '';
  add.open = true;
  if (word.matches(':disabled')) return 'Дождитесь сохранения слова и попробуйте ещё раз.';
  const existing = word.value.trim().toLowerCase();
  if (existing && existing !== term.trim().toLowerCase()) {
    word.focus();
    return 'В форме уже есть другое слово. Сохраните его или очистите поле.';
  }
  if (meaning.value.trim() && meaning.value.trim() !== translation) {
    meaning.focus();
    return 'Уже есть свой перевод. Очистите поле, чтобы подставить другой.';
  }
  fillEmpty(word, term);
  fillEmpty(meaning, translation);
  meaning.focus();
  return '';
}

function lookup(body: Body<'/api/v2/lexicon/lookups'>) {
  return read(api.POST('/api/v2/lexicon/lookups', { body }));
}

export function Lookup({ onPick }: { onPick: (term: string, translation: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [externalTerm, setExternalTerm] = useState<string>();
  const [matches, setMatches] = useState<Awaited<ReturnType<typeof lookup>>>();
  const revision = useRef(0);
  const id = useId();
  return (
    <details>
      <summary>Подобрать перевод</summary>
      <Form
        label="Найти"
        success={false}
        track={false}
        refresh={false}
        onEdit={() => {
          revision.current++;
          setMatches(undefined);
        }}
        run={async (data) => {
          const current = revision.current;
          setMatches(undefined);
          const term = value(data, 'term');
          const external = term === externalTerm && data.has('external');
          if (!external) setExternalTerm(undefined);
          const result = await lookup({ term, external });
          if (current === revision.current && term === input.current?.value) setMatches(result);
        }}
      >
        <Field
          ref={input}
          required
          name="term"
          label="Английское слово"
          onChange={() => setExternalTerm(undefined)}
        />
        <label>
          <input
            type="checkbox"
            name="external"
            checked={externalTerm !== undefined}
            onChange={(event) =>
              setExternalTerm(event.target.checked ? input.current?.value : undefined)
            }
          />
          Разрешить поиск этого слова во внешнем словаре
        </label>
      </Form>
      {matches && !matches.items.length && <Empty>Подсказок нет</Empty>}
      {matches?.items.map((row, i) => (
        <div className="lookup-option stack" key={i}>
          <b id={id + i}>
            <span lang="en">
              {row.term} {row.phonetic}
            </span>
            {row.translation && ' — ' + row.translation}
          </b>
          {row.definition && <p lang="en">{row.definition}</p>}
          {row.example && <p lang="en">{row.example}</p>}
          <small>{row.source}</small>
          {row.translation.trim() &&
            row.translation.length <= 500 &&
            row.term.trim() &&
            row.term.length <= 160 && (
              <button
                type="button"
                className="quiet"
                aria-describedby={id + i}
                onClick={() => onPick(row.term, row.translation)}
              >
                Подставить перевод
              </button>
            )}
        </div>
      ))}
    </details>
  );
}
