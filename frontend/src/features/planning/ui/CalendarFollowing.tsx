import { locale, tr } from '../../../shared/i18n';
import { useLayoutEffect, useRef, useState } from 'react';
import { Temporal } from '@js-temporal/polyfill';
import { api, collect, read, RequestError, withKey, type Body } from '../../../shared/api/client';
import { useRead } from '../../../shared/api/queries';
import { useWarnOnLeave } from '../../../shared/lib/navigation';
import { asZoned, local, today } from '../../../shared/lib/time';
import { Field, Form, Remote, number, statusName, value } from '../../../shared/ui';
import { Dialog } from '../../../shared/ui/Dialog';
import { toast } from '../../../shared/ui/toast';
import type { TeacherLesson } from '../api';
import './CalendarFollowing.css';

type Anchor = TeacherLesson & { series_id: number; series_version: number };
type Move = Body<'/api/v2/lesson-series/{series_id}/moves'>;
type Slot = { lesson: TeacherLesson } & ({ skip: string } | { move: Move['dates'][number] });

function shiftedDates(items: TeacherLesson[], anchor: TeacherLesson, zone: string, form: FormData) {
  const first = Temporal.PlainDate.from(local(anchor.start, zone));
  const target = Temporal.PlainDateTime.from(value(form, 'start'));
  const days = first.until(target.toPlainDate()).days;
  const duration = number(form, 'duration');
  return items.map((lesson): Slot => {
    if (lesson.status !== 'planned') return { lesson, skip: statusName(lesson.status) ?? lesson.status };
    if (lesson.individual_time) return { lesson, skip: tr('Индивидуальное время') };
    // Shift calendar days in the studio's zone, even across a clock change.
    const original = local(lesson.start, zone);
    const next = Temporal.PlainDate.from(original)
      .add({ days })
      .toPlainDateTime(target.toPlainTime())
      .toString({ smallestUnit: 'minute' });
    if (next === original && duration === lesson.duration)
      return { lesson, skip: tr('Время совпадает') };
    const start = asZoned(next, zone);
    if (Date.parse(start) <= Date.now())
      throw new RequestError(422, 'calendar.past', tr('Выберите время в будущем.'));
    return { lesson, move: { lesson_id: lesson.id, expected_version: lesson.version, start, duration } };
  });
}

function FollowingForm({
  anchor,
  items,
  zone,
  onMoved,
}: {
  anchor: Anchor;
  items: TeacherLesson[];
  zone: string;
  onMoved: () => void;
}) {
  const [preview, setPreview] = useState<Slot[]>();
  const heading = useRef<HTMLHeadingElement>(null);
  useWarnOnLeave(!!preview);
  useLayoutEffect(() => {
    heading.current?.focus();
  }, [preview]);
  const dates = preview?.flatMap((slot) => ('move' in slot ? [slot.move] : []));
  const format = new Intl.DateTimeFormat(locale, {
    timeZone: zone,
    weekday: 'short',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  const stamp = (start: string) => format.format(new Date(start));
  return (
    <div data-dirty={!!preview || undefined}>
      <Form
        label={preview ? tr('Подтвердить перенос') : tr('Проверить даты')}
        refresh={!!preview}
        disabled={dates?.length === 0}
        success={false}
        onEdit={() => setPreview(undefined)}
        run={async (form, key) => {
          if (!dates) {
            setPreview(shiftedDates(items, anchor, zone, form));
            return;
          }
          await api.POST('/api/v2/lesson-series/{series_id}/moves', {
            params: { path: { series_id: anchor.series_id } },
            headers: withKey(key),
            body: {
              expected_version: anchor.series_version,
              timezone: zone,
              include_individual: false,
              dates,
            },
          });
          onMoved();
          toast(tr('Расписание серии обновлено · перенесено занятий ') + dates.length);
        }}
      >
        <p>
          {tr('«{0}»', anchor.title.trim() || tr('Без темы'))} · {stamp(anchor.start)}.{' '}
          {anchor.individual_time &&
            tr('Эта встреча останется на месте. Её дата нужна для расчёта сдвига. ')}
          {tr(
            'Сдвинем даты на одно и то же число дней до конца серии. Время и длительность станут общими.',
          )}
        </p>
        <small>
          {tr('Часовой пояс · ')}
          {zone}
          {tr('. Индивидуальные переносы и занятия с другим статусом останутся без изменений.')}
        </small>
        <Field
          name="start"
          type="datetime-local"
          label={
            anchor.individual_time
              ? tr('Дата для расчёта сдвига и общее время')
              : tr('Новые дата и время')
          }
          required
          min={today(zone) + 'T00:00'}
          defaultValue={local(anchor.start, zone)}
        />
        <Field
          name="duration"
          label={tr('Длительность серии, мин')}
          type="number"
          min={1}
          max={120}
          required
          defaultValue={anchor.duration}
        />
        {preview && dates && (
          <>
            <h3 ref={heading} tabIndex={-1}>
              {tr('К переносу · ')}
              {dates.length}
              {tr('. Без изменений · ')}
              {preview.length - dates.length}
            </h3>
            {dates.length ? (
              <small>{tr('Проверим, свободно ли время, при подтверждении.')}</small>
            ) : (
              <p role="status">{tr('Нет изменений. Выберите другую дату, время или длительность.')}</p>
            )}
            <ol className="following-preview" tabIndex={0} aria-label={tr('Даты занятий')}>
              {preview.map((slot) => (
                <li className="series-date" key={slot.lesson.id}>
                  <div>{slot.lesson.title.trim() || tr('Без темы')}</div>
                  <small>
                    {'move' in slot && tr('Было · ')}
                    {stamp(slot.lesson.start)} · {slot.lesson.duration}
                    {tr(' мин')}
                  </small>
                  <div>
                    {'skip' in slot ? (
                      <small>
                        {tr('Без изменений · ')}
                        {slot.skip}
                      </small>
                    ) : (
                      <strong>
                        {tr('Стало · ')}
                        {stamp(slot.move.start)} · {slot.move.duration}
                        {tr(' мин')}
                      </strong>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          </>
        )}
      </Form>
    </div>
  );
}

function FollowingLessons({
  anchor,
  zone,
  onMoved,
}: {
  anchor: Anchor;
  zone: string;
  onMoved: () => void;
}) {
  const query = useRead(['lessons-following', anchor.student_id, anchor.start], (signal) =>
    collect((cursor) =>
      read(
        api.GET('/api/v2/students/{student_id}/lessons', {
          signal,
          params: {
            path: { student_id: anchor.student_id },
            query: { from: anchor.start, ...(cursor ? { cursor } : {}) },
          },
        }),
      ),
    ),
  );
  return (
    <Remote query={query}>
      {(rows) => {
        const items = rows.filter(
          (item): item is TeacherLesson =>
            'series_id' in item &&
            item.series_id === anchor.series_id &&
            item.student_id === anchor.student_id &&
            Date.parse(item.start) >= Date.parse(anchor.start),
        );
        if (
          !items.some((item) => item.id === anchor.id && item.version === anchor.version) ||
          items.some((item) => item.series_version !== anchor.series_version)
        ) {
          return (
            <p role="alert">
              {tr('Расписание изменилось. Обновите календарь и выберите занятие ещё раз.')}
            </p>
          );
        }
        return (
          <FollowingForm
            key={[
              zone,
              anchor.series_version,
              ...items.map((item) => item.id + '/' + item.version),
            ].join(',')}
            anchor={anchor}
            items={items}
            zone={zone}
            onMoved={onMoved}
          />
        );
      }}
    </Remote>
  );
}

export function MoveFollowing({
  lesson,
  zone,
  studentName,
  disabled,
  onMoved,
}: {
  lesson: TeacherLesson;
  zone: string;
  studentName: string | undefined;
  disabled: boolean;
  onMoved: () => void;
}) {
  const [anchor, setAnchor] = useState<Anchor>();
  const { series_id, series_version } = lesson;
  if (
    !series_id ||
    series_version == null ||
    lesson.status !== 'planned' ||
    Date.parse(lesson.start) <= Date.now()
  )
    return null;
  return (
    <>
      <button
        type="button"
        className="quiet"
        disabled={disabled}
        aria-haspopup="dialog"
        onClick={() => setAnchor({ ...lesson, series_id, series_version })}
      >
        {lesson.individual_time
          ? tr('Перенести следующие занятия')
          : tr('Перенести это и следующие занятия')}
      </button>
      {lesson.individual_time && (
        <small>
          {tr('У этой встречи индивидуальное время. При переносе серии она останется на месте.')}
        </small>
      )}
      {anchor && (
        <Dialog
          title={
            (anchor.individual_time ? tr('Следующие занятия') : tr('Это и следующие занятия')) +
            (studentName ? ' · ' + studentName : '')
          }
          onClose={() => setAnchor(undefined)}
        >
          {series_version === anchor.series_version && lesson.version === anchor.version ? (
            <FollowingLessons anchor={anchor} zone={zone} onMoved={onMoved} />
          ) : (
            <p role="alert">{tr('Расписание изменилось. Выберите занятие ещё раз.')}</p>
          )}
        </Dialog>
      )}
    </>
  );
}
