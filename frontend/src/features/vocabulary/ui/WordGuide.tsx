import { tr } from '../../../shared/i18n';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, Info, Plus } from 'lucide-react';
import { api, read, RequestError } from '../../../shared/api/client';
import { useScope } from '../../../shared/api/queries';
import './lexicon.css';

async function lookup(term: string, external: boolean) {
  return (await read(api.POST('/api/v2/lexicon/lookups', { body: { term, external } }))).items;
}
type Suggestion = Awaited<ReturnType<typeof lookup>>[number];

type Props = {
  term: string;
  onTranslation?: (translation: string) => string;
};

export function WordGuide(props: Props) {
  const term = props.term.trim().replace(/\s+/g, ' ');
  return /[a-z]/i.test(term) && term.length <= 160 ? <Guide key={term} {...props} term={term} /> : null;
}

function Guide({ term, onTranslation }: Props) {
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [warning, setWarning] = useState('');
  const [extra, setExtra] = useState<Suggestion[]>();
  const [externalError, setExternalError] = useState('');
  const [busy, setBusy] = useState(false);
  const editing = !!onTranslation;
  useEffect(() => {
    if (!editing) return;
    const timer = setTimeout(() => setReady(true), 350);
    return () => clearTimeout(timer);
  }, [editing]);
  const local = useQuery({
    queryKey: [...useScope(), 'dictionary', term],
    queryFn: () => lookup(term, false),
    enabled: ready || open,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const result = local.isError ? null : local.data;
  // Never put this request in the query cache: automatic refetch could send the term again.
  async function searchExternal() {
    if (busy) return;
    setBusy(true);
    setExternalError('');
    try {
      setExtra(await lookup(term, true));
    } catch (error) {
      setExternalError(
        error instanceof RequestError && error.status === 429
          ? tr('Слишком много запросов. Повторите через минуту.')
          : tr('Внешний словарь временно недоступен. Попробуйте позже.'),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="voc-guide">
      {onTranslation &&
        result?.map(
          ({ translation }, i) =>
            translation && (
              <div className="voc-suggestion" key={i}>
                <span>
                  {tr('Перевод из словаря · ')}
                  <b>{translation}</b>
                </span>
                {translation.length <= 500 && (
                  <button
                    type="button"
                    className="link"
                    onClick={() => setWarning(onTranslation(translation))}
                  >
                    <Plus size={16} aria-hidden />
                    {tr('Подставить перевод')}
                  </button>
                )}
              </div>
            ),
        )}
      {warning && <small role="alert">{warning}</small>}
      <div className="voc-guide-action">
        <button
          type="button"
          className="link voc-guide-toggle"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <ChevronDown size={16} aria-hidden />
          {tr('Словарная справка')}
        </button>
        {(editing || open) && result?.some((entry) => entry.source.includes('WikDict')) && (
          <GuideInfo label={tr('Источник переводов и лицензия')}>
            {tr('Сверьте значение с контекстом. FreeDict и')}{' '}
            <a href="https://www.wikdict.com/page/download" target="_blank" rel="noreferrer">
              WikDict
            </a>{' '}
            · Karl Bartel · DBnary ·{' '}
            <a href="https://en.wiktionary.org" target="_blank" rel="noreferrer">
              Wiktionary
            </a>{' '}
            ·{' '}
            <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer">
              CC BY-SA 4.0
            </a>
          </GuideInfo>
        )}
      </div>
      {(open || ready) &&
        (result === undefined ? (
          <small role="status">{tr('Ищем в словаре…')}</small>
        ) : result === null ? (
          <div className="voc-suggestion" role="status">
            {tr('Локальные подсказки временно недоступны.')}
            <button type="button" className="link" onClick={() => void local.refetch()}>
              {tr('Повторить поиск')}
            </button>
          </div>
        ) : !result.length ? (
          <small role="status">{tr('В локальном словаре нет подсказок.')}</small>
        ) : (
          open && result.map((entry, i) => <Meaning key={i} entry={entry} />)
        ))}
      {open && (
        <div className="voc-external">
          {extra ? (
            <>
              <a href="https://dictionaryapi.dev/" target="_blank" rel="noreferrer">
                Free Dictionary API
              </a>
              {extra.length ? (
                extra.map((entry, i) => <Meaning key={i} entry={entry} />)
              ) : (
                <small role="status">{tr('Во внешнем словаре ничего не найдено.')}</small>
              )}
            </>
          ) : (
            <>
              <div className="voc-guide-action">
                <button type="button" className="link" disabled={busy} onClick={searchExternal}>
                  {busy ? tr('Ищем во внешнем словаре…') : tr('Искать во внешнем словаре')}
                </button>
                <GuideInfo label={tr('Что передаётся во внешний словарь')}>
                  {tr('При поиске')}{' '}
                  <a href="https://dictionaryapi.dev/" target="_blank" rel="noreferrer">
                    dictionaryapi.dev
                  </a>{' '}
                  {tr('получит только слово или фразу «{0}».', term)}
                </GuideInfo>
              </div>
              {externalError && <small role="status">{externalError}</small>}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function GuideInfo({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [shown, setShown] = useState(false);
  return (
    <div
      className="voc-guide-info"
      onKeyDown={(event) => {
        if (shown && event.key === 'Escape') {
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
        className="link"
        aria-label={label}
        title={label}
        aria-expanded={shown}
        aria-controls={id}
        onClick={() => setShown(!shown)}
      >
        <Info aria-hidden />
      </button>
      <small id={id} hidden={!shown}>
        {children}
      </small>
    </div>
  );
}

function Meaning({ entry }: { entry: Suggestion }) {
  const { term, phonetic, translation, definition, example, collocations, synonyms, antonyms, source } =
    entry;
  return (
    <div className="voc-meaning">
      <p>
        <strong lang="en">{term}</strong>
        {phonetic && <span lang="en"> {phonetic}</span>}
        {translation && ' — ' + translation}
      </p>
      {definition && <p lang="en">{definition}</p>}
      {example && (
        <p className="voc-model">
          {tr('Пример для сравнения · ')}
          <span lang="en">{example}</span>
        </p>
      )}
      {!!collocations?.length && (
        <p>
          {tr('Сочетания · ')}
          <span lang="en">{collocations.join(' · ')}</span>
        </p>
      )}
      {!!synonyms?.length && (
        <p>
          {tr('Синонимы · ')}
          <span lang="en">{synonyms.join(', ')}</span>
        </p>
      )}
      {!!antonyms?.length && (
        <p>
          {tr('Антонимы · ')}
          <span lang="en">{antonyms.join(', ')}</span>
        </p>
      )}
      {source && !source.includes('WikDict') && source !== 'Free Dictionary API' && (
        <small>{source}</small>
      )}
    </div>
  );
}
