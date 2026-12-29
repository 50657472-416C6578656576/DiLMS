import { locale, tr } from '../shared/i18n';
import { type ReactNode } from 'react';
import { useAccount } from '../shared/api/queries';
import { Illustration } from './shell/Illustration';
import { useStudio } from './shell/Studio';

export function DayHeading({ children }: { children?: ReactNode }) {
  const { timezone } = useAccount();
  const date = new Intl.DateTimeFormat(locale, {
    timeZone: timezone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(new Date());
  return (
    <div className="day-heading">
      <div>
        <p className="studio-kicker">
          {date} · {timezone.split('/').at(-1)?.replaceAll('_', ' ')}
        </p>
        <h1>{tr('Сегодня')}</h1>
      </div>
      {children}
    </div>
  );
}

export function MeetingBanner({
  eyebrow,
  title,
  detail,
  children,
}: {
  eyebrow: string;
  title: string;
  detail: ReactNode;
  children: ReactNode;
}) {
  const { mascot } = useStudio();
  return (
    <section className="next-meeting">
      <div className="meeting-copy">
        <p className="studio-kicker">{eyebrow}</p>
        <h2>{title}</h2>
        <div className="inline meeting-detail">{detail}</div>
        <div className="inline">{children}</div>
      </div>
      <Illustration mascot={mascot} />
    </section>
  );
}
