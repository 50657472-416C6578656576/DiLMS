import { locale, tr } from '../../../shared/i18n';
import { Fragment, useState, type ReactNode } from 'react';
import { api, read, collect, type Read } from '../../../shared/api/client';
import { useAccount, useRead } from '../../../shared/api/queries';
import { dateLabel, monthAt } from '../../../shared/lib/time';
import { Remote } from '../../../shared/ui';
import { AttemptAnswer, ComparisonResult, outcome, type Submission } from './Answers';
import './PupilProgress.css';

type Summary = Read<'/api/v2/students/{student_id}/progress'>;
export type RenderGrade = (item: Submission, onDirtyChange: (dirty: boolean) => void) => ReactNode;

export function PublishedReport({ text }: { text: string }) {
  // Only interpret the complete template inserted by ReportEditor. Free-form reports stay intact.
  const sections = text.split(
    /^(Достижения|Рекомендации|Цели на следующий месяц|Achievements|Recommendations|Goals for next month)\r?$/m,
  );
  if (
    sections.length !== 7 ||
    sections[0]?.trim() ||
    ![
      'Достижения|Рекомендации|Цели на следующий месяц',
      'Achievements|Recommendations|Goals for next month',
    ].includes([sections[1], sections[3], sections[5]].join('|'))
  )
    return (
      <p className="answer" dir="auto">
        {text}
      </p>
    );
  return (
    <div className="pupil-progress-grid">
      {[1, 3, 5].map((index) => (
        <div key={index}>
          <h3>
            {[tr('Достижения'), tr('Рекомендации'), tr('Цели на следующий месяц')][(index - 1) / 2]}
          </h3>
          <p className="answer" dir="auto">
            {sections[index + 1]?.trim()}
          </p>
        </div>
      ))}
    </div>
  );
}

function ratio(correct: number, total: number) {
  return total ? correct + tr(' из ') + total : '—';
}

function MonthResults({ data, student_id }: { data: Summary; student_id: number }) {
  const teacher = useAccount().role === 'teacher';
  const attended = data.completed + data.missed;
  const checked = data.checked ?? data.attempts;
  const homework = [
    data.homework_pending && tr('В работе · ') + data.homework_pending,
    data.homework_submitted && tr('На проверке · ') + data.homework_submitted,
    data.homework_revision && tr('На доработке · ') + data.homework_revision,
  ].filter(Boolean);
  return (
    <section className="paper stack" aria-label={tr('Итоги месяца')}>
      <h2>{tr('Итоги месяца')}</h2>
      <div className="pupil-progress-grid pupil-progress-facts">
        <div>
          <h3>{tr('Занятия')}</h3>
          <strong>
            {Math.floor(data.minutes / 60)}
            {tr(' ч ')}
            {data.minutes % 60}
            {tr(' мин')}
          </strong>
          <p>
            {tr('Проведено · ')}
            {data.completed}
          </p>
          <p>
            {tr('Пропущено · ')}
            {data.missed}
          </p>
          <p>
            {tr('Посещаемость · ')}
            {attended ? Math.round((100 * data.completed) / attended) + '%' : '—'}
          </p>
          {data.planned !== undefined && (
            <p>
              {tr('В плане · ')}
              {data.planned}
            </p>
          )}
          {data.cancelled !== undefined && (
            <p>
              {tr('Отменено · ')}
              {data.cancelled}
            </p>
          )}
        </div>
        <div>
          <h3>{tr('Домашние задания')}</h3>
          <strong>{data.homework}</strong>
          <p>
            {data.homework
              ? tr('Завершено · ') + data.finished + tr(' из ') + data.homework
              : tr('Заданий пока нет')}
          </p>
          {homework.map((count) => (
            <p key={count}>{count}</p>
          ))}
          <p>{tr('С уроков этого месяца')}</p>
          <a href={teacher ? '#works/' + student_id + '/homework' : '#works/homework'}>
            {tr('К заданиям')}
          </a>
        </div>
        <div>
          <h3>{tr('Словарь')}</h3>
          <strong>{ratio(data.vocabulary_correct, data.vocabulary_attempts)}</strong>
          <p>{data.vocabulary_attempts ? tr('Верно без подсказки') : tr('Пока нет повторений')}</p>
          {data.vocabulary_choices !== undefined && data.vocabulary_recognized !== undefined && (
            <p>
              {tr('Выбор · ')}
              {ratio(data.vocabulary_recognized, data.vocabulary_choices)}
            </p>
          )}
          {data.vocabulary_written !== undefined && data.vocabulary_produced !== undefined && (
            <p>
              {tr('Ввод · ')}
              {ratio(data.vocabulary_produced, data.vocabulary_written)}
            </p>
          )}
          <a href={teacher ? '#words/' + student_id : '#words'}>{tr('К словам')}</a>
        </div>
        <div>
          <h3>{tr('Попытки')}</h3>
          <strong>{data.attempts}</strong>
          <p>
            {tr('С подсказкой · ')}
            {data.assisted}
          </p>
          <p>
            {tr('Без подсказки · ')}
            {data.attempts - data.assisted}
          </p>
        </div>
        <div>
          <h3>{tr('Верные ответы')}</h3>
          <strong>{ratio(data.correct, checked)}</strong>
          <p>{tr('По автопроверке')}</p>
          <p>
            {tr('Без подсказки · ')}
            {data.independent_correct}
          </p>
        </div>
        <div>
          <h3>{tr('Оценки преподавателя')}</h3>
          <strong>
            {data.average_score === null
              ? '—'
              : data.average_score.toLocaleString(locale, { maximumFractionDigits: 1 })}
          </strong>
          <p>{data.average_score === null ? tr('Оценок пока нет') : tr('Средний балл из 100')}</p>
        </div>
      </div>
    </section>
  );
}

function Skills({ items, month }: { items: Summary['skills']; month: string }) {
  const label = (period: string) =>
    new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
      new Date(period + '-01T00:00:00Z'),
    );
  return (
    <section className="paper stack" aria-label={tr('Навыки и темы')}>
      <h2>{tr('Навыки и темы')}</h2>
      {items?.length ? (
        <>
          <p>
            {tr(
              'Сколько первых ответов без подсказки автопроверка засчитала как верные. Ответы с подсказкой показаны отдельно.',
            )}
          </p>
          <table className="pupil-progress-skills">
            <thead>
              <tr>
                <th scope="col">{tr('Навык')}</th>
                <th scope="col">{label(monthAt(month, -1))}</th>
                <th scope="col">{label(month)}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.skill}>
                  <th scope="row">{item.skill}</th>
                  <td>
                    {item.previous_attempts
                      ? item.previous_correct + tr(' из ') + item.previous_attempts
                      : '—'}
                  </td>
                  <td>
                    {item.attempts ? item.correct + tr(' из ') + item.attempts : '—'}
                    {!!item.assisted && (
                      <small>
                        {tr('С подсказкой · ')}
                        {item.assisted}
                      </small>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : (
        <p>{tr('Здесь появятся результаты заданий с указанным навыком или темой.')}</p>
      )}
    </section>
  );
}

function mark({ grade }: Submission) {
  const score = grade?.score == null ? tr('Без оценки') : grade.score + tr(' из 100');
  return grade?.is_test ? tr('Тест · ') + score : score;
}

function Submitted({ item }: { item: Submission }) {
  return (
    <div key={item.id} className="attempt">
      <AttemptAnswer item={item} />
      <small>
        {item.assisted ? tr('С подсказкой') : tr('Без подсказки')} · {outcome(item.correct)}
      </small>
      {(item.grade?.is_test || item.grade?.score != null || item.correct === null) && (
        <strong>{mark(item)}</strong>
      )}
    </div>
  );
}

function ChooseAnswer({
  label,
  options,
  current,
  choose,
  timezone,
}: {
  label: string;
  options: Submission[];
  current: Submission;
  choose: (value: number) => void;
  timezone: string;
}) {
  return (
    <label>
      {label}
      <select
        aria-label={label}
        value={current.id}
        onChange={(event) => choose(Number(event.target.value))}
      >
        {options.map((item) => (
          <option value={item.id} key={item.id}>
            {dateLabel(item.submitted_at, timezone)} ·{' '}
            {item.mode === 'homework' ? tr('Дома') : tr('В классе')} ·{' '}
            {item.number === 1 ? tr('Первый ответ') : tr('Попытка ') + item.number}
            {(item.grade?.is_test || item.grade?.score != null) && ' · ' + mark(item)} ·{' '}
            {item.prompt.slice(0, 80)}
          </option>
        ))}
      </select>
    </label>
  );
}

function Pair({
  options,
  answers,
  timezone,
}: {
  options: Submission[];
  answers: Submission[];
  timezone: string;
}) {
  const [left, setLeft] = useState<number>();
  const [right, setRight] = useState<number>();
  const first = options.find((row) => row.id === left) ?? options[0];
  if (!first) return null;
  const others = options.filter((row) => row.assignment_id !== first.assignment_id);
  const second = others.find((row) => row.id === right) ?? others.at(-1);
  if (!second) return null;
  function work(label: string, rows: Submission[], answer: Submission, choose: (value: number) => void) {
    // The monthly history is newest first, including retries of the same assignment.
    const last = answers.find((row) => row.assignment_id === answer.assignment_id);
    return (
      <div className="stack">
        <ChooseAnswer
          label={label}
          options={rows}
          current={answer}
          choose={choose}
          timezone={timezone}
        />
        <strong className="answer" dir="auto">
          {answer.prompt}
        </strong>
        <small>{last === answer ? tr('Единственный ответ') : tr('Первый ответ')}</small>
        <Submitted item={answer} />
        {last && last !== answer && (
          <>
            <small>
              {tr('Последний ответ · ')}
              {dateLabel(last.submitted_at, timezone)}
            </small>
            <Submitted item={last} />
          </>
        )}
      </div>
    );
  }
  return (
    <div className="columns">
      {work(tr('Первая работа'), options, first, setLeft)}
      {work(tr('Вторая работа'), others, second, setRight)}
    </div>
  );
}

function MonthAnswers({
  answers,
  timezone,
  renderGrade,
  onDirtyChange,
  discard,
}: {
  answers: Submission[];
  timezone: string;
  renderGrade?: RenderGrade | undefined;
  onDirtyChange: (dirty: boolean) => void;
  discard: () => boolean;
}) {
  const teacher = useAccount().role === 'teacher';
  const [selected, setSelected] = useState(answers[0]?.id);
  const [skill, setSkill] = useState('');
  const answer = answers.find((row) => row.id === selected) ?? answers[0];
  if (!answer) return <p>{tr('Нет отправленных ответов за месяц.')}</p>;
  const groups = new Map<string, Submission[]>();
  const mistakes = new Map<string, Set<number>>();
  for (const row of answers) {
    if (!row.skill) continue;
    if (row.number === 1) {
      const options = groups.get(row.skill) ?? [];
      options.push(row);
      groups.set(row.skill, options);
    }
    if (row.correct === false) {
      const ids = mistakes.get(row.skill) ?? new Set<number>();
      ids.add(row.assignment_id);
      mistakes.set(row.skill, ids);
    }
  }
  const repeated = [...mistakes].filter(([, ids]) => ids.size >= 2);
  const independent = answers.filter((row) => row.number === 1 && !row.assisted && row.correct !== null);
  const tests = answers.filter((row) => row.grade?.is_test);
  const skills = [...groups.keys()].filter((name) => (groups.get(name)?.length ?? 0) >= 2);
  const current = skills.includes(skill) ? skill : skills[0];
  return (
    <>
      {current && (
        <>
          <label>
            {tr('Навык для сравнения')}
            <select
              aria-label={tr('Навык для сравнения')}
              value={current}
              onChange={(event) => setSkill(event.target.value)}
            >
              {skills.map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
          </label>
          <Pair
            key={current}
            options={[...(groups.get(current) ?? [])].reverse()}
            answers={answers}
            timezone={timezone}
          />
        </>
      )}
      <div>
        <h3>{tr('Повторяющиеся ошибки')}</h3>
        <p>
          {repeated.length
            ? tr('Задания с ошибками по темам за месяц · ') +
              repeated.map(([name, ids]) => name + ' (' + ids.size + ')').join(', ')
            : tr('Пока нет тем с ошибками в двух разных заданиях за месяц.')}
        </p>
      </div>
      <section className="stack" aria-label={tr('Работы за месяц')}>
        <h3>{tr('Работы за месяц')}</h3>
        <div>
          <p>
            {tr('Верно с первого раза без подсказки ·')}{' '}
            {independent.length
              ? independent.filter((row) => row.correct).length + tr(' из ') + independent.length
              : '—'}
          </p>
          <p>
            {tr('Повторные попытки · ')}
            {answers.filter((row) => row.number > 1).length}
          </p>
          <p>
            {tr('Свободные ответы без оценки ·')}{' '}
            {answers.filter((row) => row.correct === null && row.grade?.score == null).length}
          </p>
          <p>
            {tr('Тестов · ')}
            {tests.length}
          </p>
          {!!tests.length && (
            <p>
              {tr('Баллы за тесты из 100 · ')}
              {tests.map((row) => row.grade?.score ?? '—').join(', ')}
            </p>
          )}
        </div>
        <ChooseAnswer
          label={teacher ? tr('Работа для оценки') : tr('Отправленный ответ')}
          options={answers}
          current={answer}
          timezone={timezone}
          choose={(id) => {
            if (id !== answer.id && discard()) setSelected(id);
          }}
        />
        <small>
          {answer.skill || tr('Без темы')} ·{' '}
          {answer.number === 1 ? tr('Первый ответ') : tr('Попытка ') + answer.number}
        </small>
        <strong className="answer" dir="auto">
          {answer.prompt}
        </strong>
        <Submitted item={answer} />
        {teacher && renderGrade && (
          <Fragment key={answer.id}>{renderGrade(answer, onDirtyChange)}</Fragment>
        )}
      </section>
    </>
  );
}

type Props = {
  data: Summary;
  student_id: number;
  month: string;
  timezone: string;
  renderGrade?: RenderGrade | undefined;
};

function PupilComparison({ data, student_id, month, timezone, renderGrade }: Props) {
  const [open, setOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  function discard() {
    if (dirty && !window.confirm(tr('Есть несохранённая оценка. Отменить изменения?'))) return false;
    setDirty(false);
    return true;
  }
  const answers = useRead(
    ['progress-attempts', student_id, month],
    (signal) =>
      collect((cursor) =>
        read(
          api.GET('/api/v2/students/{student_id}/progress/attempts', {
            signal,
            params: { path: { student_id }, query: cursor ? { month, cursor } : { month } },
          }),
        ),
      ),
    undefined,
    open && data.attempts > 0,
  );
  const items = data.comparisons;
  return (
    <section className="paper stack" aria-label={tr('Сравнение работ')}>
      <h2>{tr('Сравнение работ')}</h2>
      {!items.length ? (
        <p>{tr('Для сравнения нужны первые ответы за месяц на два разных задания с одним навыком.')}</p>
      ) : (
        <>
          <p>{tr('Первые попытки в разных заданиях с одним навыком за месяц')}</p>
          {!open &&
            items.map((pair) => (
              <div className="row" key={pair.before_id}>
                <strong>{pair.skill}</strong>
                <ComparisonResult pair={pair} />
              </div>
            ))}
        </>
      )}
      {!!data.attempts && (
        <button
          type="button"
          className="quiet"
          aria-expanded={open}
          onClick={() => {
            if (!open || discard()) setOpen(!open);
          }}
        >
          {open ? tr('Скрыть ответы') : tr('Посмотреть ответы за месяц')}
        </button>
      )}
      {open && data.attempts > 0 && (
        <Remote query={answers}>
          {(rows) =>
            (!answers.isError || dirty) && (
              <MonthAnswers
                answers={rows}
                timezone={timezone}
                renderGrade={renderGrade}
                onDirtyChange={setDirty}
                discard={discard}
              />
            )
          }
        </Remote>
      )}
    </section>
  );
}

export function PupilProgress(props: Props) {
  const { data, student_id, month } = props;
  return (
    <>
      <MonthResults data={data} student_id={student_id} />
      <Skills items={data.skills} month={month} />
      <PupilComparison key={student_id + '/' + month} {...props} />
    </>
  );
}
