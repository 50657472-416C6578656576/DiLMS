import { tr } from '../../../shared/i18n';
import { RequestError, type Body } from '../../../shared/api/client';
type Draft = Body<'/api/v2/drafts'>;
type Block = Draft['blocks'][number];
const bad = () =>
  new RequestError(422, 'draft.json', tr('Проверьте JSON с названием и блоками предложения.'));
function list(raw: unknown) {
  if (raw == null) return [];
  if (!Array.isArray(raw) || !raw.every((x): x is string => typeof x === 'string')) throw bad();
  return raw;
}
function block(raw: unknown): Block {
  if (!raw || typeof raw !== 'object' || !('kind' in raw) || !('prompt' in raw)) throw bad();
  const { kind, prompt } = raw;
  if (
    typeof prompt !== 'string' ||
    (kind !== 'choice' && kind !== 'gap' && kind !== 'open' && kind !== 'text')
  )
    throw bad();
  return {
    kind,
    prompt,
    hint: 'hint' in raw && typeof raw.hint === 'string' ? raw.hint : '',
    choices: list('choices' in raw ? raw.choices : null),
    accepted: list('accepted' in raw ? raw.accepted : null),
  };
}
export function imported(value: string): Draft {
  let result: unknown;
  try {
    result = JSON.parse(value);
  } catch {
    throw bad();
  }
  if (
    !result ||
    typeof result !== 'object' ||
    !('title' in result) ||
    typeof result.title !== 'string' ||
    !('blocks' in result) ||
    !Array.isArray(result.blocks)
  )
    throw bad();
  return {
    title: result.title,
    blocks: result.blocks.map(block),
    mode: 'mode' in result && result.mode === 'homework' ? 'homework' : 'lesson',
    due: 'due' in result && typeof result.due === 'string' ? result.due : null,
  };
}
