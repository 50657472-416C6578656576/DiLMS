import { parts } from "./formats";
import "./formats.css";

export function LessonTable({
  prompt,
  choices,
}: {
  prompt: string;
  choices: string[];
}) {
  const [headers, ...rows] = choices.map(parts);
  return (
    <div
      className="cr-table-scroll"
      role="region"
      aria-label="Таблица"
      tabIndex={0}
    >
      <table className="cr-lesson-table">
        <caption>{prompt}</caption>
        <thead>
          <tr>
            {headers.map((text, i) => (
              <th scope="col" key={i}>
                {text}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ListeningPlayer({ file }: { file?: string }) {
  return file ? (
    <audio
      controls
      preload="none"
      src={file}
      aria-label="Запись для аудирования"
    />
  ) : null;
}
