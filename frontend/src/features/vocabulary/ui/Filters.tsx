import { locale, tr } from '../../../shared/i18n';
import type { Ref } from 'react';
import { api, collect, read } from '../../../shared/api/client';
import { useRead } from '../../../shared/api/queries';
import { Search } from 'lucide-react';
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
const normalized = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();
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
        ].some((value) => value && normalized(value).includes(text))),
  );
}

export type LessonSource = { title: string; version: number; hidden: boolean; current: boolean };

export function useWordSources(
  student_id: number,
  items: Entry[] = [],
  room?: Live,
  questions: { lesson_id: number | null }[] = [],
) {
  const otherLesson = ({ lesson_id }: { lesson_id: number | null }) =>
    lesson_id != null && lesson_id !== room?.lesson.id;
  // Opening the lesson drawer should not load the full calendar for a question alone.
  const lessons = useWordLessons(
    student_id,
    items.some(otherLesson) || (!room && questions.some(otherLesson)),
  );
  const sources = new Map<number, LessonSource>();
  if (lessons.isSuccess) {
    for (const lesson of lessons.data) {
      if (lesson.student_id === student_id)
        sources.set(lesson.id, {
          title: lesson.title,
          version: lesson.version,
          hidden: 'published' in lesson && !lesson.published,
          current: false,
        });
    }
  }
  if (room && room.lesson.student_id === student_id)
    sources.set(room.lesson.id, {
      title: room.lesson.title,
      version: room.lesson.version,
      hidden: room.role === 'teacher' && !room.lesson.published,
      current: true,
    });
  return sources;
}

export function WordFilters({
  sources,
  room,
  items,
  filters,
  setFilters,
  search,
}: {
  sources: Map<number, LessonSource>;
  room?: Live | undefined;
  items: Entry[];
  filters: Filters;
  setFilters: (next: Filters) => void;
  search?: Ref<HTMLInputElement>;
}) {
  const lessonIds = new Set(items.map((item) => item.lesson_id ?? null));
  if (room) lessonIds.add(room.lesson.id);
  if (filters.lesson) lessonIds.add(filters.lesson === 'null' ? null : Number(filters.lesson));
  const topics = new Map<string, string>();
  for (const { topic } of items) if (topic) topics.set(normalized(topic), topic);
  if (filters.topic && !topics.has(filters.topic)) topics.set(filters.topic, filters.topic);
  return (
    <div className="word-filters">
      <div className="word-search">
        <Search size={17} aria-hidden />
        <input
          ref={search}
          name="filter"
          aria-label={tr('Поиск по словарю')}
          type="search"
          placeholder={tr('Слово, перевод или тема')}
          value={filters.query}
          onChange={(event) => setFilters({ ...filters, query: event.target.value })}
        />
      </div>
      <select
        aria-label={tr('Фильтр по уроку')}
        title={sources.get(Number(filters.lesson))?.title}
        value={filters.lesson}
        onChange={(event) => setFilters({ ...filters, lesson: event.target.value })}
      >
        <option value="">{tr('Все уроки')}</option>
        {[...lessonIds].map((id) => (
          <option key={String(id)} value={String(id)}>
            {id === null ? tr('Вне уроков') : sources.get(id)?.title || tr('Урок №') + id}
          </option>
        ))}
      </select>
      {!!topics.size && (
        <select
          aria-label={tr('Фильтр по теме')}
          title={topics.get(filters.topic)}
          value={filters.topic}
          onChange={(event) => setFilters({ ...filters, topic: event.target.value })}
        >
          <option value="">{tr('Все темы')}</option>
          {[...topics]
            .sort((a, b) => a[1].localeCompare(b[1], locale))
            .map(([id, title]) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
        </select>
      )}
      <div className="inline word-toggles">
        <label>
          <input
            type="checkbox"
            checked={filters.noExamples}
            onChange={(event) => setFilters({ ...filters, noExamples: event.target.checked })}
          />
          {tr('Без примеров')}
        </label>
        <label>
          <input
            type="checkbox"
            checked={filters.noDefinition}
            onChange={(event) => setFilters({ ...filters, noDefinition: event.target.checked })}
          />
          {tr('Без определения')}
        </label>
        {(filters.weakOnly || items.some(needsPractice)) && (
          <label>
            <input
              type="checkbox"
              checked={filters.weakOnly}
              onChange={(event) => setFilters({ ...filters, weakOnly: event.target.checked })}
            />
            {tr('С ошибкой или подсказкой')}
          </label>
        )}
        {Object.values(filters).some(Boolean) && (
          <button type="button" className="link" onClick={() => setFilters(allWords)}>
            {tr('Все слова')}
          </button>
        )}
      </div>
    </div>
  );
}
