import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { go } from '../lib/navigation';
import { monthAt } from '../lib/time';

type Props = { month: string } & (
  { route: (month: string) => string } | { onChange: (month: string) => void }
);

export function MonthPicker(props: Props) {
  function choose(month: string) {
    if (!month) return;
    if ('route' in props) go(props.route(month));
    else props.onChange(month);
  }

  function step(direction: -1 | 1) {
    const next = monthAt(props.month, direction);
    const label = direction < 0 ? 'Предыдущий месяц' : 'Следующий месяц';
    const Icon = direction < 0 ? ChevronLeft : ChevronRight;
    return 'route' in props ? (
      <a href={'#' + props.route(next)} aria-label={label}>
        <Icon />
      </a>
    ) : (
      <button type="button" className="quiet" onClick={() => choose(next)} aria-label={label}>
        <Icon />
      </button>
    );
  }

  return (
    <div className="inline month between">
      {step(-1)}
      <div className="month-field">
        <input
          aria-label="Месяц"
          name="month"
          type="month"
          value={props.month}
          onChange={(event) => choose(event.target.value)}
        />
        <span aria-hidden="true">
          {new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' })
            .format(new Date(props.month + '-01T00:00:00Z'))
            .replace(/ г\.$/, '')}
          <CalendarDays size={16} />
        </span>
      </div>
      {step(1)}
    </div>
  );
}
