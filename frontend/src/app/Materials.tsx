import { tr } from '../shared/i18n';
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
      <h1>{tr('Материалы')}</h1>
      <nav className="inline" aria-label={tr('Материалы преподавателя')}>
        <a
          className={library ? 'button quiet' : 'button'}
          href="#drafts"
          aria-current={!library ? 'page' : undefined}
        >
          {tr('Из чата')}
        </a>
        <a
          className={library ? 'button' : 'button quiet'}
          href="#library"
          aria-current={library ? 'page' : undefined}
        >
          {tr('Библиотека')}
        </a>
      </nav>
      {library ? (
        <section className="paper stack">
          <h2>{tr('Библиотека')}</h2>
          <p>
            {tr('Откройте конструктор в ')}
            <a href="#calendar">{tr('нужном уроке')}</a>
            {tr(', чтобы сохранить шаблон или добавить упражнение из библиотеки.')}
          </p>
          <Library />
        </section>
      ) : (
        <Drafts draftId={draftId} />
      )}
    </main>
  );
}
