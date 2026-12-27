import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ChevronDown, Info, Plus } from "lucide-react";
import { api } from "../api";
import { createLexicon, search, type Suggestion } from "./lexicon";
import "./lexicon.css";

const Lexicon = createContext<ReturnType<typeof createLexicon> | null>(null);

export function LexiconProvider({ children }: { children: ReactNode }) {
  const [lookup] = useState(() => createLexicon(api));
  return <Lexicon.Provider value={lookup}>{children}</Lexicon.Provider>;
}

type Props = {
  term: string;
  editing?: boolean;
  onTranslation?: (translation: string) => void;
};

export default function WordGuide(props: Props) {
  const term = props.term.trim().replace(/\s+/g, " ");
  return /[a-z]/i.test(term) ? (
    <Guide key={term} {...props} term={term} />
  ) : null;
}

function Guide({ term, editing, onTranslation }: Props) {
  const { local, external } = useContext(Lexicon)!;
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<Suggestion[] | null>();
  const [extra, setExtra] = useState<Suggestion[] | null>();
  const [busy, setBusy] = useState(false);
  const load = (editing || open) && result === undefined;
  useEffect(() => {
    if (load) return search(local, term, editing ? 400 : 0, setResult);
  }, [term, local, editing, load]);

  // Only a deliberate click can send this term outside the studio.
  // Changing the term remounts Guide, isolating in-flight responses.
  async function searchExternal() {
    if (busy) return;
    setBusy(true);
    try {
      setExtra(await external(term));
    } catch {
      setExtra(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="voc-guide">
      {editing &&
        onTranslation &&
        result?.map(
          ({ translation }, i) =>
            translation && (
              <div className="voc-suggestion" key={i}>
                <span>
                  Перевод из словаря · <b>{translation}</b>
                </span>
                {translation.length <= 500 && (
                  <button
                    type="button"
                    className="ui-link"
                    onClick={() => onTranslation(translation)}
                  >
                    <Plus aria-hidden />
                    Подставить перевод
                  </button>
                )}
              </div>
            ),
        )}
      <div className="voc-guide-action">
        <button
          type="button"
          className="ui-link voc-guide-toggle"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <ChevronDown aria-hidden />
          Словарная справка
        </button>
        {(editing || open) &&
          result?.some((entry) => entry.source === "WikDict") && (
            <GuideInfo label="Источник переводов и лицензия">
              Сверьте значение с контекстом.{" "}
              <a
                href="https://www.wikdict.com/page/download"
                target="_blank"
                rel="noreferrer"
              >
                WikDict
              </a>{" "}
              · Karl Bartel (26.11.2026) ·{" "}
              <a
                href="https://en.wiktionary.org"
                target="_blank"
                rel="noreferrer"
              >
                Wiktionary
              </a>{" "}
              ·{" "}
              <a
                href="https://creativecommons.org/licenses/by-sa/4.0/"
                target="_blank"
                rel="noreferrer"
              >
                CC BY-SA 4.0
              </a>
            </GuideInfo>
          )}
      </div>
      {(open || editing) &&
        (result === undefined ? (
          <span className="ui-sub" role="status">
            Ищем в словаре…
          </span>
        ) : result === null ? (
          <div className="voc-suggestion" role="status">
            Локальные подсказки временно недоступны.
            <button
              type="button"
              className="ui-link"
              onClick={() => setResult(undefined)}
            >
              Повторить поиск
            </button>
          </div>
        ) : !result.length ? (
          <span className="ui-sub" role="status">
            В локальном словаре нет подсказок.
          </span>
        ) : (
          open && result.map((entry, i) => <Meaning key={i} entry={entry} />)
        ))}
      {open && (
        <div className="voc-external">
          {extra ? (
            <>
              <a
                href="https://dictionaryapi.dev/"
                target="_blank"
                rel="noreferrer"
              >
                Free Dictionary API
              </a>
              {extra.length ? (
                extra.map((entry, i) => <Meaning key={i} entry={entry} />)
              ) : (
                <span className="ui-sub" role="status">
                  Во внешнем словаре ничего не найдено.
                </span>
              )}
            </>
          ) : (
            <>
              <div className="voc-guide-action">
                <button
                  type="button"
                  className="ui-link"
                  disabled={busy}
                  onClick={searchExternal}
                >
                  {busy
                    ? "Ищем во внешнем словаре…"
                    : "Искать во внешнем словаре"}
                </button>
                <GuideInfo label="Что передаётся во внешний словарь">
                  При поиске{" "}
                  <a
                    href="https://dictionaryapi.dev/"
                    target="_blank"
                    rel="noreferrer"
                  >
                    dictionaryapi.dev
                  </a>{" "}
                  получит только слово или фразу «{term}».
                </GuideInfo>
              </div>
              {!busy && extra === null && (
                <span className="ui-sub" role="status">
                  Внешний словарь временно недоступен. Попробуйте позже.
                </span>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function GuideInfo({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [shown, setShown] = useState(false);
  return (
    <div
      className="voc-guide-info"
      onKeyDown={(event) => {
        if (shown && event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          setShown(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="ui-icon"
        aria-label={label}
        title={label}
        aria-expanded={shown}
        aria-controls={id}
        onClick={() => setShown(!shown)}
      >
        <Info aria-hidden />
      </button>
      <small id={id} className="ui-sub" hidden={!shown}>
        {children}
      </small>
    </div>
  );
}

function Meaning({ entry }: { entry: Suggestion }) {
  const {
    term,
    phonetic,
    translation,
    definition,
    example,
    collocations,
    synonyms,
    antonyms,
    source,
  } = entry;
  return (
    <div className="voc-meaning">
      <p>
        <strong lang="en">{term}</strong>
        {phonetic && <span lang="en"> {phonetic}</span>}
        {translation && " — " + translation}
      </p>
      {definition && <p lang="en">{definition}</p>}
      {example && (
        <p className="voc-model">
          Пример для сравнения · <span lang="en">{example}</span>
        </p>
      )}
      {!!collocations?.length && (
        <p>
          Сочетания · <span lang="en">{collocations.join(" · ")}</span>
        </p>
      )}
      {!!synonyms?.length && (
        <p>
          Синонимы · <span lang="en">{synonyms.join(", ")}</span>
        </p>
      )}
      {!!antonyms?.length && (
        <p>
          Антонимы · <span lang="en">{antonyms.join(", ")}</span>
        </p>
      )}
      {source && source !== "WikDict" && source !== "Free Dictionary API" && (
        <small className="ui-sub">{source}</small>
      )}
    </div>
  );
}
