import type { Ref } from 'react';
import { api, collect, read } from '../../../shared/api/client';
import { useRead } from '../../../shared/api/queries';
import { Field } from '../../../shared/ui';
import { needsPractice } from './Progress';
import type { Entry, Live } from './Words';

export function useWordLessons(student_id: number, enabled: boolean) {
  return useRead(
    ['word-lessons', student_id],
    (signal) =>
      collect((cursor) =>
        read(
          api.GET('/api/v2/students/{student_id}/lessons', {
            signal,
            params: { path: { student_id }, query: cursor ? { cursor } : {} },
          }),
        ),
      ),
    undefined,
    enabled,
  );
}

export const allWords = {
  query: '',
  lesson: '',
  topic: '',
  noExamples: false,
  noDefinition: false,
  weakOnly: false,
};
type Filters = typeof allWords;
const normalized = (text: string) => text.trim().toLowerCase();
export function selectionOf(items: Entry[], filters: Filters) {
  const { query, lesson, topic, noExamples, noDefinition, weakOnly } = filters;
  const text = normalized(query);
  if (!text && !lesson && !topic && !noExamples && !noDefinition && !weakOnly) return items;
  return items.filter(
    (item) =>
      (!lesson || lesson === String(item.lesson_id)) &&
      (!topic || topic === normalized(item.topic)) &&
      (!noExamples || !item.examples.length) &&
      (!noDefinition || !item.definition) &&
      (!weakOnly || needsPractice(item)) &&
      (!text ||
        [
          item.term,
          item.translation,
          item.topic,
          item.definition,
          ...item.aliases,
          ...item.examples,
        ].some((value) => value?.toLowerCase().includes(text))),
  );
}

export function WordFilters({
  student_id,
  room,
  items,
  filters,
  setFilters,
  search,
}: {
  student_id: number;
  room?: Live | undefined;
  items: Entry[];
  filters: Filters;
  setFilters: (next: Filters) => void;
  search?: Ref<HTMLInputElement>;
}) {
  const lessonIds = new Set(items.map((item) => item.lesson_id ?? null));
  if (room) lessonIds.add(room.lesson.id);
  if (filters.lesson) lessonIds.add(filters.lesson === 'null' ? null : Number(filters.lesson));
  const lessons = useWordLessons(
    student_id,
    [...lessonIds].some((id) => id !== null && id !== room?.lesson.id),
  );
  const titles = new Map(
    lessons.isSuccess
      ? lessons.data.filter((row) => row.student_id === student_id).map((row) => [row.id, row.title])
      : [],
  );
  if (room) titles.set(room.lesson.id, room.lesson.title);
  const topics = new Map<string, string>();
  for (const { topic } of items) if (topic) topics.set(normalized(topic), topic);
  if (filters.topic && !topics.has(filters.topic)) topics.set(filters.topic, filters.topic);
  return (
    <>
      <Field
        ref={search}
        name="filter"
        label="Слово, перевод или тема"
        type="search"
        value={filters.query}
        onChange={(event) => setFilters({ ...filters, query: event.target.value })}
      />
      <div className="review-options">
        <label>
          Фильтр по уроку
          <select
            value={filters.lesson}
            onChange={(event) => setFilters({ ...filters, lesson: event.target.value })}
          >
            <option value="">Все уроки</option>
            {[...lessonIds].map((id) => (
              <option key={String(id)} value={String(id)}>
                {id === null ? 'Вне уроков' : titles.get(id) || 'Урок №' + id}
              </option>
            ))}
          </select>
        </label>
        {!!topics.size && (
          <label>
            Фильтр по теме
            <select
              value={filters.topic}
              onChange={(event) => setFilters({ ...filters, topic: event.target.value })}
            >
              <option value="">Все темы</option>
              {[...topics]
                .sort((a, b) => a[1].localeCompare(b[1], 'ru'))
                .map(([id, title]) => (
                  <option key={id} value={id}>
                    {title}
                  </option>
                ))}
            </select>
          </label>
        )}
      </div>
      <div className="inline word-filters">
        <label>
          <input
            type="checkbox"
            checked={filters.noExamples}
            onChange={(event) => setFilters({ ...filters, noExamples: event.target.checked })}
          />
          Без примеров
        </label>
        <label>
          <input
            type="checkbox"
            checked={filters.noDefinition}
            onChange={(event) => setFilters({ ...filters, noDefinition: event.target.checked })}
          />
          Без определения
        </label>
        {(filters.weakOnly || items.some(needsPractice)) && (
          <label>
            <input
              type="checkbox"
              checked={filters.weakOnly}
              onChange={(event) => setFilters({ ...filters, weakOnly: event.target.checked })}
            />
            С ошибкой или подсказкой
          </label>
        )}
      </div>
      {Object.values(filters).some(Boolean) && (
        <button type="button" className="link" onClick={() => setFilters(allWords)}>
          Все слова
        </button>
      )}
    </>
  );
}
