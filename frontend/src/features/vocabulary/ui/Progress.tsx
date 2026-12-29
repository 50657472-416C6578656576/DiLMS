import { locale, tr } from '../../../shared/i18n';
import { useState, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ChartNoAxesColumn, Check, Lightbulb, X } from 'lucide-react';
import type { Read } from '../../../shared/api/client';
import { useScope } from '../../../shared/api/queries';
import { Dialog } from '../../../shared/ui/Dialog';
import type { Entry } from './Words';

const outcomes = {
  correct: { label: tr('Самостоятельно'), Icon: Check },
  assisted: { label: tr('С подсказкой'), Icon: Lightbulb },
  wrong: { label: tr('Ошибка'), Icon: X },
};

export function needsPractice(entry: Entry) {
  const last = entry.review?.recent.at(-1);
  return last === 'wrong' || last === 'assisted';
}

// A due date is already a calendar day in the pupil's timezone.
const date = new Intl.DateTimeFormat(locale, {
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
      <small>{total ? passed + tr(' из ') + total : tr('Пока нет попыток')}</small>
    </div>
  );
}

function Report({ items }: { items: Entry[] }) {
  // Only the server knows which cards are due in the pupil's timezone. Reuse the
  // active review queue without loading a second deck just to show statistics.
  const client = useQueryClient();
  const scope = useScope();
  const queue = useSyncExternalStore(client.getQueryCache().subscribe, () =>
    client.getQueryState<Read<'/api/v2/students/{student_id}/reviews'>['items']>([
      ...scope,
      'reviews',
      items[0]?.student_id,
      false,
    ]),
  );
  const due = new Map(
    queue?.status === 'success' && !queue.isInvalidated && queue.fetchStatus === 'idle' && queue.data
      ? queue.data.map((card) => [card.entry_id, card])
      : [],
  );
  const rows = items.flatMap((entry) => {
    const stat = entry.review;
    if (!stat || !(stat.choices || stat.written)) return [];
    const card = due.get(entry.id);
    const today = card?.meaning_version === entry.meaning_version && card.due_on === stat.due_on;
    return [{ entry, stat, last: stat.recent.at(-1), weak: needsPractice(entry), today }];
  });
  const sum = (field: 'choices' | 'recognized' | 'written' | 'produced' | 'assisted') =>
    rows.reduce((total, row) => total + row.stat[field], 0);
  const weak = rows.filter((row) => row.weak).length;
  return (
    <>
      <p>
        {tr(
          'Учитываются первые ответы по расписанию для слов из текущей подборки. Самооценка, свободная тренировка, закрепление и другие верные варианты ответа не влияют на проценты.',
        )}
      </p>
      <div className="word-scores">
        <Score title={tr('Верный выбор')} passed={sum('recognized')} total={sum('choices')} />
        <Score title={tr('Верный ввод')} passed={sum('produced')} total={sum('written')} />
      </div>
      {!rows.length ? (
        <p>
          {tr(
            'Здесь появятся результаты после первого упражнения по расписанию с выбором или вводом ответа.',
          )}
        </p>
      ) : (
        <>
          <p>
            {tr('Проценты показывают верные ответы без помощи. С подсказкой · ')}
            {sum('assisted')}
          </p>
          <div>
            <h3>
              {tr('По словам · ')}
              {rows.length}
            </h3>
            <small>
              {tr('Сначала слова с ошибкой или подсказкой в последней попытке (')}
              {weak}
              {tr('). До пяти последних попыток, свежая справа.')}
            </small>
          </div>
          <ul className="word-history">
            {rows
              .sort((a, b) => Number(b.weak) - Number(a.weak))
              .map(({ entry, stat, last, today }) => (
                <li key={entry.id}>
                  <div>
                    <strong lang="en">{entry.term}</strong>
                    {entry.translation && <p>{entry.translation}</p>}
                    <small>
                      {last && outcomes[last].label}
                      {stat.due_on && (
                        <>
                          {last && ' · '}
                          {tr('Повтор')}{' '}
                          {today ? (
                            <time dateTime={stat.due_on}>{tr('сегодня')}</time>
                          ) : (
                            <ReviewDate day={stat.due_on} />
                          )}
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
        <ChartNoAxesColumn size={17} aria-hidden />
        {tr(' Статистика')}
      </button>
      {open && (
        <Dialog title={tr('Статистика слов')} onClose={() => setOpen(false)}>
          <Report items={items} />
        </Dialog>
      )}
    </>
  );
}
