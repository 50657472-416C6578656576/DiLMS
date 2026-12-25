import {
  memo,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import type { Ink, Mark, Point } from "./useBoard";

export const inks: Record<Ink, string> = {
  ink: "#18312c",
  green: "#118052",
  blue: "#225cb0",
  red: "#bf4232",
};

function position(event: PointerEvent<SVGSVGElement>): Point {
  const { left, top, width, height } =
    event.currentTarget.getBoundingClientRect();
  return [
    Math.min(
      1000,
      Math.max(0, Math.round((1000 * (event.clientX - left)) / width)),
    ),
    Math.min(
      600,
      Math.max(0, Math.round((600 * (event.clientY - top)) / height)),
    ),
  ];
}

// Keep both endpoints, even for long, high-frequency stylus strokes.
function sample(points: Point[]): Point[] {
  if (points.length <= 256) return points;
  return Array.from(
    { length: 256 },
    (_, i) => points[Math.round((i * (points.length - 1)) / 255)],
  );
}

export const Drawing = memo(function Drawing({
  mark,
  id,
}: {
  mark: Mark;
  id?: number;
}) {
  const color = inks[mark.payload.color];
  if (mark.kind === "stroke") {
    const points = mark.payload.points;
    return (
      <polyline
        data-board-id={id}
        points={(points.length === 1 ? [points[0], points[0]] : points).join(
          " ",
        )}
        fill="none"
        stroke={color}
        strokeWidth="5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    );
  }
  const { at, text } = mark.payload;
  const lines = text.match(/.{1,36}/gu) ?? [];
  const width = Math.max(...lines.map((line) => Array.from(line).length)) * 22;
  const x = Math.min(at[0], 992 - width);
  const y = Math.max(36, Math.min(at[1], 590 - lines.length * 42 + 42));
  return (
    <text
      data-board-id={id}
      x={x}
      y={y}
      fill={color}
      fontSize={36}
      fontFamily="monospace"
      xmlSpace="preserve"
    >
      {lines.map((line, index) => (
        <tspan
          key={index}
          x={x}
          dy={index ? 42 : 0}
          textLength={Array.from(line).length * 22}
          lengthAdjust="spacingAndGlyphs"
        >
          {line}
        </tspan>
      ))}
    </text>
  );
});

type SurfaceProps = {
  enabled: boolean;
  color: Ink;
  writing: boolean;
  place: (point: Point) => void;
  draw: (mark: Mark) => void;
  children: ReactNode;
};

export function Surface({
  enabled,
  color,
  writing,
  place,
  draw,
  children,
}: SurfaceProps) {
  const pen = useRef<{ id: number; color: Ink; points: Point[] } | null>(null);
  const [preview, setPreview] = useState<Mark>();

  function start(event: PointerEvent<SVGSVGElement>) {
    if (!enabled || !event.isPrimary || event.button !== 0 || pen.current)
      return;
    const at = position(event);
    if (writing) {
      event.preventDefault();
      place(at);
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    pen.current = { id: event.pointerId, color, points: [at] };
    setPreview({ kind: "stroke", payload: { color, points: [at] } });
  }

  function cancel(event: PointerEvent<SVGSVGElement>) {
    if (pen.current?.id !== event.pointerId) return;
    pen.current = null;
    setPreview(undefined);
  }

  function move(event: PointerEvent<SVGSVGElement>, finish = false) {
    const line = pen.current;
    if (line?.id !== event.pointerId) return;
    if (!enabled) return cancel(event);
    const at = position(event);
    const [x, y] = line.points[line.points.length - 1];
    if (x !== at[0] || y !== at[1]) line.points.push(at);
    if (line.points.length > 1024) line.points = sample(line.points);
    const mark: Mark = {
      kind: "stroke",
      payload: {
        color: line.color,
        points: finish ? sample(line.points) : [...line.points],
      },
    };
    if (!finish) return setPreview(mark);
    cancel(event);
    draw(mark);
  }

  return (
    <svg
      className="board-surface"
      data-tool={!enabled ? "view" : writing ? "text" : "pen"}
      aria-label="Общая доска"
      role="img"
      viewBox="0 0 1000 600"
      onPointerDown={start}
      onPointerMove={(event) => move(event)}
      onPointerUp={(event) => move(event, true)}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
    >
      {children}
      {preview && <Drawing mark={preview} />}
    </svg>
  );
}
