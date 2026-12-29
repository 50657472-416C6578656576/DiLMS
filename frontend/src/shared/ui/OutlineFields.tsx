import { tr } from '../i18n';
import { Note, value } from './index';

// Imported V1 outlines keep their original field names. V2 also accepts free-form lines.
const fields = {
  goals: tr('Цели урока'),
  grammar: tr('Грамматика'),
  vocabulary: tr('Лексика'),
  skills: tr('Навыки'),
  materials: tr('Материалы'),
  outcome: tr('Ожидаемый результат'),
  homework: tr('План домашней работы'),
};
function splitOutline(lines: string[]) {
  const values = new Map<string, string>();
  const extra: string[] = [];
  for (const line of lines) {
    const key = Object.keys(fields).find((k) => line.startsWith(k + ' — '));
    if (key && !values.has(key)) values.set(key, line.slice(key.length + 3));
    else extra.push(line);
  }
  return { values, extra };
}
export function OutlineFields({ outline, prefix = '' }: { outline: string[]; prefix?: string }) {
  const { values, extra } = splitOutline(outline);
  return (
    <>
      {' '}
      {Object.entries(fields).map(([key, label]) => (
        <Note key={key} name={prefix + key} label={label} rows={2} defaultValue={values.get(key)} />
      ))}
      <Note name={prefix + 'other'} label={tr('Дополнительно')} defaultValue={extra.join('\n')} />
    </>
  );
}

export function readOutline(data: FormData, outline: string[], prefix = '') {
  const { extra } = splitOutline(outline);
  const sections = Object.keys(fields).flatMap((key) => {
    const text = value(data, prefix + key);
    return text.trim() ? [key + ' — ' + text] : [];
  });
  const text = value(data, prefix + 'other');
  // Keep multi-line and duplicate custom sections intact when editing only the title.
  const rest = text === extra.join('\n') ? extra : text.split('\n').filter(Boolean);
  return [...sections, ...rest];
}
