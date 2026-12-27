import { Plug } from 'lucide-react';
import { Library } from '../features/content';
import { Drafts } from '../features/integrations';

export default function Materials() {
  return (
    <main className="stack">
      <div className="inline between">
        <h1>Материалы</h1>
        <a className="inline" href="#connections">
          <Plug size={17} /> ChatGPT и MCP
        </a>
      </div>
      <div className="columns">
        <Drafts />
        <section className="paper stack">
          <h2>Библиотека</h2>
          <p>
            Откройте конструктор в <a href="#calendar">нужном уроке</a>, чтобы сохранить шаблон или
            добавить упражнение из библиотеки.
          </p>
          <Library />
        </section>
      </div>
    </main>
  );
}
