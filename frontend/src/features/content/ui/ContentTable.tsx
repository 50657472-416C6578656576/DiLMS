import { tr } from '../../../shared/i18n';
import { useState } from 'react';
import { tableRows } from '../model/table';
import './Builder.css';

type TableOptions = readonly { text: string }[];

export function ContentTable({ prompt, options }: { prompt: string; options: TableOptions }) {
  const rows = tableRows(prompt, options);
  const headings = options.length ? rows.shift() : undefined;
  return (
    <div className="table content-table" role="region" aria-label={tr('Таблица')} tabIndex={0}>
      <table>
        {headings && (
          <>
            <caption>{prompt}</caption>
            <thead>
              <tr>
                {headings.map((cell, index) => (
                  <th scope="col" key={index}>
                    {cell}
                  </th>
                ))}
              </tr>
            </thead>
          </>
        )}
        <tbody>
          {rows.map((line, i) => (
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

export function TableEditor({ options }: { options: TableOptions }) {
  const [cells, setCells] = useState(() => (options.length ? tableRows('', options) : []));
  const [width, setWidth] = useState(cells[0]?.length ?? 2);
  const [height, setHeight] = useState(cells.length || 2);
  // Keep cropped cells until save, so reducing the dimensions is reversible.
  const rows = Array.from({ length: height }, (_, i) =>
    Array.from({ length: width }, (_, j) => cells[i]?.[j] ?? ''),
  );
  return (
    <>
      <div className="builder-dimensions">
        <label>
          {tr('Столбцы')}
          <select value={width} onChange={(event) => setWidth(Number(event.target.value))}>
            {[2, 3, 4, 5, 6].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <label>
          {tr('Строки данных')}
          <select value={height - 1} onChange={(event) => setHeight(Number(event.target.value) + 1)}>
            {Array.from({ length: 19 }, (_, i) => (
              <option key={i}>{i + 1}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="table builder-grid" role="region" aria-label={tr('Ячейки таблицы')} tabIndex={0}>
        {rows.map((row, i) => (
          <div key={i}>
            <input type="hidden" name="row" value={JSON.stringify(row)} />
            {row.map((cell, j) => (
              <textarea
                key={j}
                rows={2}
                maxLength={300}
                required={!options.length && (i === 0 || (j === 0 && !row.some((cell) => cell.trim())))}
                aria-label={i ? tr('Строка {0}, столбец {1}', i, j + 1) : tr('Заголовок {0}', j + 1)}
                placeholder={i ? '' : tr('Заголовок {0}', j + 1)}
                value={cell}
                onChange={(event) => {
                  const next = [...cells];
                  next[i] = [...(cells[i] ?? [])];
                  next[i][j] = event.target.value;
                  setCells(next);
                }}
              />
            ))}
          </div>
        ))}
      </div>
    </>
  );
}
