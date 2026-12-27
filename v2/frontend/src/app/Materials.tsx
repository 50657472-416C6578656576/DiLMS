import { Library } from '../features/content';
import { Drafts } from '../features/integrations';

export default function Materials() {
  return (
    <main className="stack">
      <div className="inline between">
        <h1>Материалы</h1>
        <a href="#connections">Подключения</a>
      </div>
      <section className="paper stack">
        <h2>Библиотека</h2>
        <p>
          Откройте конструктор в <a href="#calendar">нужном уроке</a>, чтобы сохранить шаблон или
          добавить упражнение из библиотеки.
        </p>
        <Library />
      </section>
      <Drafts />
    </main>
  );
}
