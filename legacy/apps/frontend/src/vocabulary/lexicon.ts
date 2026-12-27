export type Suggestion = {
  term: string;
  translation?: string;
  phonetic?: string;
  definition?: string;
  example?: string;
  collocations?: string[];
  synonyms?: string[];
  antonyms?: string[];
  source?: string;
};

type Lookup = (term: string) => Promise<Suggestion[]>;
type Query = (
  path: string,
  body: { term: string; external?: true },
) => Promise<{ entries: Suggestion[] }>;

export function createLexicon(request: Query) {
  const path = "lexicon/lookup";
  return {
    local: createLookup(
      async (term) => (await request(path, { term })).entries,
    ),
    external: async (term: string) =>
      (await request(path, { term, external: true })).entries,
  };
}

// Share in-flight and completed results inside one open dictionary only.
function createLookup(query: Lookup): Lookup {
  const cache = new Map<string, Promise<Suggestion[]>>();
  return (term) => {
    const key = term.toLowerCase();
    const cached = cache.get(key);
    if (cached) return cached;
    const pending = query(term).catch((error) => {
      if (cache.get(key) === pending) cache.delete(key);
      throw error;
    });
    cache.set(key, pending);
    if (cache.size > 40) cache.delete(cache.keys().next().value!);
    return pending;
  };
}

export function search(
  lookup: Lookup,
  term: string,
  delay: number,
  receive: (result: Suggestion[] | null) => void,
) {
  let current = true;
  const timer = setTimeout(async () => {
    let entries;
    try {
      entries = await lookup(term);
    } catch {
      entries = null;
    }
    if (current) receive(entries);
  }, delay);
  return () => {
    clearTimeout(timer);
    current = false;
  };
}
