import { useState } from "react";
import {
  ArrowLeft,
  BookMarked,
  Bookmark,
  GraduationCap,
  ChartNoAxesCombined,
} from "lucide-react";
import {
  StudentName,
  Heading,
  MonthSwitch,
  useStudio,
  dayKey,
  zoneLabel,
} from "./studio";
import type { Student } from "./types";
import { Performance } from "./progress";
import { MonthlyReport } from "./reports";
import { Independent } from "./independent";

export function LearningLinks() {
  const { state } = useStudio();
  const student = state.students[0];
  if (state.me.teacher || !student || student.archived) return null;
  return (
    <div className="ui-row">
      <a className="ui-btn ui-soft" href={"#progress/" + student.id}>
        <ChartNoAxesCombined /> Мой прогресс
      </a>
      <a className="ui-btn ui-soft" href="#practice">
        <GraduationCap /> Практика
      </a>
      <a className="ui-btn ui-soft" href="#bookmarks">
        <Bookmark /> На потом
      </a>
    </div>
  );
}

export function ProgressPage({
  student,
  period,
}: {
  student: Student;
  period?: string;
}) {
  const { state } = useStudio();
  const teacher = state.me.teacher;
  const [month] = useState(() =>
    period && /^(20\d\d|2100)-(0[1-9]|1[0-2])$/.test(period)
      ? period
      : dayKey(new Date(), student.timezone).slice(0, 7),
  );
  return (
    <>
      <a
        className="ui-link ui-back"
        href={teacher ? "#student/" + student.id : "#work"}
      >
        <ArrowLeft />
        {teacher ? <StudentName student={student} /> : "Мои работы"}
      </a>
      <Heading
        title={teacher ? "Прогресс ученика" : "Мой прогресс"}
        kicker={"Время ученика · " + zoneLabel(student.timezone)}
      >
        <MonthSwitch
          month={month}
          change={(next) => {
            location.hash = "progress/" + student.id + "/" + next;
          }}
        />
      </Heading>
      <div key={student.id + "/" + month} className="ui-stack">
        {!teacher && <MonthlyReport student={student} month={month} />}
        <Performance student={student} month={month} />
        {teacher && <MonthlyReport student={student} month={month} />}
      </div>
    </>
  );
}

export function PracticePage({ student }: { student: Student }) {
  return (
    <>
      <a className="ui-link ui-back" href="#work">
        <ArrowLeft /> Мои работы
      </a>
      <Heading title="Самостоятельная практика" kicker="В своём темпе">
        <a className="ui-btn ui-soft" href="#vocabulary">
          <BookMarked /> Словарь
        </a>
      </Heading>
      <Independent student={student} />
    </>
  );
}
