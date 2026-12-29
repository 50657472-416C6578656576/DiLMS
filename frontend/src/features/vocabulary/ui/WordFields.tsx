import { tr } from '../../../shared/i18n';
import { useRef, useState, type Ref } from 'react';
import { BookOpen, BookPlus, ChevronDown, Plus } from 'lucide-react';
import { api, withKey } from '../../../shared/api/client';
import { Field, Form, Note, value } from '../../../shared/ui';
import { TranslationSuggestion } from './Lookup';
import { Pronounce } from './Pronounce';
import type { Entry, Live } from './Words';

export function lines(text: string) {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

export function meaning(data: FormData) {
  return {
    term: value(data, 'term'),
    translation: value(data, 'translation'),
    topic: value(data, 'topic'),
    aliases: lines(value(data, 'aliases')),
  };
}

export function MeaningFields({ item }: { item?: Entry }) {
  const [term, setTerm] = useState(item?.term ?? '');
  const translation = useRef<HTMLInputElement>(null);
  return (
    <>
      <div className="word-fields">
        <div className="voc-term">
          <Field
            name="term"
            label={tr('Слово или фраза')}
            lang="en"
            required
            maxLength={160}
            autoComplete="off"
            autoFocus={!!item}
            value={term}
            onChange={(event) => setTerm(event.currentTarget.value)}
            placeholder="catch up"
          />
          <Pronounce term={term} />
        </div>
        <Field
          ref={translation}
          name="translation"
          label={tr('Перевод')}
          maxLength={500}
          defaultValue={item?.translation}
          placeholder={tr('Можно добавить позже')}
        />
        <Field
          name="topic"
          label={tr('Тема')}
          maxLength={80}
          defaultValue={item?.topic}
          placeholder={tr('Работа')}
        />
      </div>
      <TranslationSuggestion term={term} translation={translation} />
    </>
  );
}

export function ExampleField({ item }: { item?: Entry }) {
  return (
    <Note
      name="examples"
      lang="en"
      label={tr('Примеры по одному на строку')}
      autoFocus={!!item}
      defaultValue={item?.examples.join('\n')}
      placeholder="Let’s catch up after work."
      rows={3}
    />
  );
}

export function DefinitionField({ item }: { item?: Entry }) {
  return (
    <Note
      name="definition"
      label={tr('Определение')}
      lang="en"
      autoFocus={!!item}
      maxLength={1000}
      defaultValue={item?.definition}
      placeholder="Explain the meaning in English…"
      rows={3}
    />
  );
}

export function AliasField({ item }: { item?: Entry }) {
  return (
    <div>
      <Note
        name="aliases"
        lang="en"
        label={tr('Другие формы по одной на строку')}
        defaultValue={item?.aliases.join('\n')}
        rows={2}
      />
      <small>
        {tr('Тренировка примет и эти ответы на английском. До 10 вариантов по 160 символов.')}
      </small>
    </div>
  );
}

export function lessonContext(room?: Live) {
  return room ? { lesson_id: room.lesson.id, lesson_version: room.lesson.version } : {};
}

export function AddWord({
  student_id,
  room,
  panel,
  onAdded,
}: {
  student_id: number;
  room: Live | undefined;
  panel: Ref<HTMLDetailsElement>;
  onAdded: () => void;
}) {
  const [dirty, setDirty] = useState(false);
  return (
    <details className="word-add" ref={panel}>
      <summary>
        <BookPlus size={19} aria-hidden />
        <span>{tr('Добавить слово')}</span>
        <ChevronDown size={16} aria-hidden />
        {dirty && <small>{tr('Черновик')}</small>}
      </summary>
      <Form
        label={
          <>
            <Plus size={17} aria-hidden />
            {tr('Добавить')}
          </>
        }
        reset
        onDirtyChange={setDirty}
        version={room ? room.lesson.id + '/' + room.lesson.version : null}
        compare={
          room && (
            <p>
              {tr('Проверьте урок перед сохранением слова. Сейчас выбран «{0}».', room.lesson.title)}
            </p>
          )
        }
        run={async (data, key) => {
          await api.POST('/api/v2/students/{student_id}/vocabulary', {
            headers: withKey(key),
            params: { path: { student_id } },
            body: {
              ...meaning(data),
              definition: value(data, 'definition'),
              examples: lines(value(data, 'examples')),
              ...lessonContext(room),
            },
          });
          onAdded();
        }}
      >
        {room && (
          <small className="inline">
            <BookOpen size={15} aria-hidden />
            {room.lesson.title}
            {room.role === 'teacher' &&
              !room.lesson.published &&
              tr(' · Ученик увидит слово после публикации.')}
          </small>
        )}
        <MeaningFields />
        <div className="word-extra-fields inline">
          <details>
            <summary>{tr('Примеры')}</summary>
            <ExampleField />
          </details>
          <details>
            <summary>{tr('Определение')}</summary>
            <DefinitionField />
          </details>
          <details>
            <summary>{tr('Варианты ответа')}</summary>
            <AliasField />
          </details>
        </div>
      </Form>
    </details>
  );
}
