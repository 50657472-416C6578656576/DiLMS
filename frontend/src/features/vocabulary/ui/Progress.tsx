import { useState } from 'react';
import { ChartNoAxesColumn, Check, Lightbulb, X } from 'lucide-react';
import { Dialog } from '../../../shared/ui/Dialog';
import type { Entry } from './Words';

const outcomes = {
  correct: { label: 'Самостоятельно', Icon: Check },
  assisted: { label: 'С подсказкой', Icon: Lightbulb },
  wrong: { label: 'Ошибка', Icon: X },
};

export function needsPractice(entry: Entry) {
  const last = entry.review?.recent.at(-1);
  return last === 'wrong' || last === 'assisted';
}

// A due date is already a calendar day in the pupil's timezone.
const date = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
export function ReviewDate({ day }: { day: string }) {
  return <time dateTime={day}>{date.format(new Date(day + 'T00:00:00Z'))}</time>;
}

function Score({ title, passed, total }: { title: string; passed: number; total: number }) {
  return (
    <div>
      <strong>{total ? Math.round((100 * passed) / total) + '%' : '—'}</strong>
      <span>{title}</span>
      <small>{total ? passed + ' из ' + total : 'Пока нет попыток'}</small>
    </div>
  );
}

function Report({ items }: { items: Entry[] }) {
  const rows = items.flatMap((entry) => {
    const stat = entry.review;
    if (!stat || !(stat.choices || stat.written)) return [];
    return [{ entry, stat, last: stat.recent.at(-1), weak: needsPractice(entry) }];
  });
  const sum = (field: 'choices' | 'recognized' | 'written' | 'produced' | 'assisted') =>
    rows.reduce((total, row) => total + row.stat[field], 0);
  const weak = rows.filter((row) => row.weak).length;
  return (
    <>
      <p>
        По словам в текущей подборке. Учитываются первые ответы по расписанию. Карточки с самооценкой и
        свободная тренировка не влияют на результат.
      </p>
      <div className="word-scores">
        <Score title="Верный выбор" passed={sum('recognized')} total={sum('choices')} />
        <Score title="Верный ввод" passed={sum('produced')} total={sum('written')} />
      </div>
      {!rows.length ? (
        <p>
          Здесь появятся результаты после первого упражнения по расписанию с выбором или вводом ответа.
        </p>
      ) : (
        <>
          <p>Проценты показывают верные ответы без помощи. С подсказкой · {sum('assisted')}</p>
          <div>
            <h3>По словам · {rows.length}</h3>
            <small>
              Сначала слова с ошибкой или подсказкой в последней попытке ({weak}). До пяти последних
              попыток, свежая справа.
            </small>
          </div>
          <ul className="word-history">
            {rows
              .sort((a, b) => Number(b.weak) - Number(a.weak))
              .map(({ entry, stat, last }) => (
                <li key={entry.id}>
                  <div>
                    <strong lang="en">{entry.term}</strong>
                    <p>{entry.translation}</p>
                    <small>
                      {last && outcomes[last].label}
                      {stat.due_on && (
                        <>
                          {last && ' · '}Повтор <ReviewDate day={stat.due_on} />
                        </>
                      )}
                    </small>
                  </div>
                  <span className="word-outcomes">
                    {stat.recent.map((outcome, index) => {
                      const { Icon, label } = outcomes[outcome];
                      return (
                        <Icon key={index} size={17} className={outcome} role="img" aria-label={label} />
                      );
                    })}
                  </span>
                </li>
              ))}
          </ul>
        </>
      )}
    </>
  );
}

export function Progress({ items }: { items: Entry[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="quiet" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <ChartNoAxesColumn size={17} aria-hidden /> Статистика
      </button>
      {open && (
        <Dialog title="Статистика слов" onClose={() => setOpen(false)}>
          <Report items={items} />
        </Dialog>
      )}
    </>
  );
}
