import { Fragment } from "react";
import { Bold, Italic, Highlighter, Heading2, List } from "lucide-react";

function tokens(line: string) {
  return line
    .split(/(\*\*[^*\n]+\*\*|==[^=\n]+==|\*[^*\n]+\*)/g)
    .map((token, index) => {
      if (index % 2 === 0) return { text: token };
      if (token.startsWith("**"))
        return { tag: "strong" as const, text: token.slice(2, -2) };
      if (token.startsWith("=="))
        return { tag: "mark" as const, text: token.slice(2, -2) };
      return { tag: "em" as const, text: token.slice(1, -1) };
    });
}

// Only plain strings reach React. Neither URLs nor raw HTML can become elements.
function inline(line: string) {
  return tokens(line).map(({ tag: Tag, text }, index) =>
    Tag ? <Tag key={index}>{text}</Tag> : text,
  );
}

export function plainLessonText(text: string) {
  return text
    .split("\n")
    .map((line) =>
      tokens(line.replace(/^(?:## |- )/, ""))
        .map((token) => token.text)
        .join(""),
    )
    .join("\n");
}

export function LessonText({ text }: { text: string }) {
  const lines = text.split("\n");
  const nodes = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith("- ")) {
      const items = [];
      while (i < lines.length && lines[i].startsWith("- ")) {
        items.push(<li key={i}>{inline(lines[i].slice(2))}</li>);
        i++;
      }
      nodes.push(<ul key={i - 1}>{items}</ul>);
      i--;
      continue;
    }
    nodes.push(
      line.startsWith("## ") ? (
        <h3 key={i}>{inline(line.slice(3))}</h3>
      ) : (
        <Fragment key={i}>
          <div>{line ? inline(line) : <br />}</div>
        </Fragment>
      ),
    );
  }
  return <div className="cr-lesson-text">{nodes}</div>;
}

const tools = [
  ["Полужирный", Bold, "**", "**"],
  ["Курсив", Italic, "*", "*"],
  ["Выделить", Highlighter, "==", "=="],
  ["Подзаголовок", Heading2, "## ", ""],
  ["Список", List, "- ", ""],
] as const;
export function TextTools({
  area,
  onChange,
}: {
  area: () => HTMLTextAreaElement | null | undefined;
  onChange: (text: string) => void;
}) {
  function mark(left: string, right: string) {
    const field = area();
    if (!field) return;
    const { value, selectionStart: start, selectionEnd: end } = field;
    const from = right ? start : value.lastIndexOf("\n", start - 1) + 1;
    const original = value.slice(from, end);
    const decorated = original
      .split("\n")
      .map((line, index) => {
        if (!original) return left + right;
        if (!line.trim()) return line;
        const beginsLine = index > 0 || !from || value[from - 1] === "\n";
        const prefix = beginsLine ? (line.match(/^(?:## |- )/)?.[0] ?? "") : "";
        const body = line.slice(prefix.length);
        if (!right) return left + body;
        return body.trim() ? prefix + left + body + right : line;
      })
      .join("\n");
    const text = value.slice(0, from) + decorated + value.slice(end);
    if (text.length > field.maxLength) return;
    onChange(text);
    requestAnimationFrame(() => {
      field.focus();
      field.setSelectionRange(
        from + left.length,
        from + decorated.length - right.length,
      );
    });
  }
  return (
    <div
      className="cr-row cr-rich-tools"
      role="group"
      aria-label="Форматирование"
    >
      {tools.map(([name, Icon, left, right]) => (
        <button
          type="button"
          key={name}
          aria-label={name}
          title={name}
          className="cr-button cr-icon"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => mark(left, right)}
        >
          <Icon size={16} />
        </button>
      ))}
    </div>
  );
}
