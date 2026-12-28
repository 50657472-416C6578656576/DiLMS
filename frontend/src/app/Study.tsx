import { useAccount, useRead } from '../shared/api/queries';
import { Remote, Empty } from '../shared/ui';
import { listStudents } from '../features/identity';
import { Progress, Bookmark } from '../features/progress';
import { Ledger } from '../features/billing';
import { Words } from '../features/vocabulary';
import { usePanelStudent } from './shell/PupilNavigation';

type Props = {
  section: 'words' | 'progress' | 'billing';
  id: number;
  month: string;
  wordId?: number | undefined;
};

function Content({ section, id, month, wordId, pupil }: Props & { pupil?: string }) {
  if (section === 'billing')
    return pupil !== undefined ? (
      <Ledger key={id} student_id={id} studentName={pupil} />
    ) : (
      <Empty>Оплата доступна преподавателю.</Empty>
    );
  if (section === 'progress')
    return <Progress key={id + '-' + month} initialMonth={month} student_id={id} />;
  return (
    <Words
      key={id}
      student_id={id}
      wordId={wordId}
      bookmark={(entry_id) =>
        pupil !== undefined ? null : <Bookmark student_id={id} source={{ entry_id }} />
      }
    />
  );
}

function TeacherStudy(props: Props) {
  const panelStudent = usePanelStudent();
  const students = useRead(['students', false], (signal) => listStudents(signal));
  const { section, id, wordId } = props;
  return (
    <Remote query={students}>
      {(items) => {
        const selected = id || panelStudent;
        const pupil = items.find((person) => person.id === selected && !person.archived);
        if (wordId !== undefined && (!id || !pupil))
          return <Empty>Слово из закладки недоступно в этом словаре.</Empty>;
        if (!pupil) {
          if (!items.some((person) => !person.archived))
            return <Empty>Добавьте ученика, чтобы открыть раздел.</Empty>;
          if (!selected) return <Empty>Выберите ученика в панели, чтобы открыть раздел.</Empty>;
          return (
            <Empty>
              {
                {
                  words: 'Словарь недоступен.',
                  progress: 'Прогресс недоступен.',
                  billing: 'Оплата недоступна.',
                }[section]
              }{' '}
              Выберите активного ученика.
            </Empty>
          );
        }
        return <Content {...props} id={pupil.id} pupil={pupil.name} />;
      }}
    </Remote>
  );
}

export default function Study(props: Props) {
  const { section, id, wordId } = props;
  const user = useAccount();
  return (
    <main className="stack">
      <h1>{{ words: 'Словарь', progress: 'Прогресс', billing: 'Оплата' }[section]}</h1>
      {user.role === 'teacher' ? (
        <TeacherStudy {...props} />
      ) : user.role !== 'student' || !user.student_id ? (
        <Empty>Профиль ученика недоступен.</Empty>
      ) : section === 'words' && !!id && id !== user.student_id ? (
        <Empty>
          {wordId !== undefined ? 'Слово из закладки недоступно в этом словаре.' : 'Словарь недоступен.'}
        </Empty>
      ) : (
        <Content {...props} id={user.student_id} />
      )}
    </main>
  );
}
