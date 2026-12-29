import { Library } from '../features/content';
import { Drafts } from '../features/integrations';

export default function Materials({
  library = false,
  draftId = 0,
}: {
  library?: boolean;
  draftId?: number;
}) {
  return (
    <main className="stack">
      <h1>Материалы</h1>
      <nav className="inline" aria-label="Материалы преподавателя">
        <a
          className={library ? 'button quiet' : 'button'}
          href="#drafts"
          aria-current={!library ? 'page' : undefined}
        >
          Из чата
        </a>
        <a
          className={library ? 'button' : 'button quiet'}
          href="#library"
          aria-current={library ? 'page' : undefined}
        >
          Библиотека
        </a>
      </nav>
      {library ? (
        <section className="paper stack">
          <h2>Библиотека</h2>
          <p>
            Откройте конструктор в <a href="#calendar">нужном уроке</a>, чтобы сохранить шаблон или
            добавить упражнение из библиотеки.
          </p>
          <Library />
        </section>
      ) : (
        <Drafts draftId={draftId} />
      )}
    </main>
  );
}
