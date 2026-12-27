import { useLayoutEffect, useRef, useState } from "react";
import { Square, Volume2 } from "lucide-react";
import { claimAudio } from "../audioLease";
import { speakEnglish } from "./pronunciation";

export default function Pronounce({ term }: { term: string }) {
  const text = term.trim();
  return /[a-z]/i.test(text) ? <Speaker key={text} text={text} /> : null;
}

function Speaker({ text }: { text: string }) {
  const cancel = useRef<() => void>(undefined);
  const [active, setActive] = useState(false);
  const [error, setError] = useState("");
  useLayoutEffect(() => () => cancel.current?.(), []);

  const label = active ? "Остановить озвучку" : `Озвучить «${text}»`;
  return (
    <>
      <button
        type="button"
        className="ui-icon voc-speech"
        title={label}
        aria-label={label}
        onClick={() => {
          if (active) return cancel.current?.();
          setError("");
          setActive(true);
          cancel.current = speakEnglish(
            text,
            () => claimAudio("voice"),
            (message) => {
              setActive(false);
              setError(message);
            },
          );
        }}
      >
        {active ? <Square aria-hidden /> : <Volume2 aria-hidden />}
      </button>
      {error && (
        <span className="ui-sub voc-speech-note" role="status">
          {error}
        </span>
      )}
    </>
  );
}
