import { tableRows } from '../model/table';

export function ContentTable({
  prompt,
  options,
}: {
  prompt: string;
  options: readonly { text: string }[];
}) {
  return (
    <div className="table">
      <table>
        {!!options.length && <caption>{prompt}</caption>}
        <tbody>
          {tableRows(prompt, options).map((line, i) => (
            <tr key={i}>
              {line.map((cell, j) => (
                <td key={j}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
