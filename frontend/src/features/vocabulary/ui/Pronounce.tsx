import { tr } from '../../../shared/i18n';
import { useLayoutEffect, useRef, useState } from 'react';
import { Square, Volume2 } from 'lucide-react';
import { speakEnglish } from '../model/pronunciation';
import './lexicon.css';

export function Pronounce({ term }: { term: string }) {
  const text = term.trim();
  return /[a-z]/i.test(text) ? <Speaker key={text} text={text} /> : null;
}

function Speaker({ text }: { text: string }) {
  const cancel = useRef<() => void>(undefined);
  const [active, setActive] = useState(false);
  const [error, setError] = useState('');
  useLayoutEffect(() => () => cancel.current?.(), []);

  const label = active ? tr('Остановить озвучку') : tr('Озвучить «{0}»', text);
  return (
    <>
      <button
        type="button"
        className="link voc-speech"
        title={label}
        aria-label={label}
        onClick={() => {
          if (active) return cancel.current?.();
          setError('');
          setActive(true);
          cancel.current = speakEnglish(text, (message) => {
            setActive(false);
            setError(message);
          });
        }}
      >
        {active ? <Square aria-hidden /> : <Volume2 aria-hidden />}
      </button>
      {error && (
        <small className="voc-speech-note" role="status">
          {error}
        </small>
      )}
    </>
  );
}
