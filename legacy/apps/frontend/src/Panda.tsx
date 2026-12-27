import {
  memo,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type Ref,
} from "react";
import "./panda.css";

export type PandaHandle = { cheer: () => void };
type Role = "teacher" | "student" | "admin";
type Action = "cheer" | "wave";

function PandaArt({ role }: { role: Role }) {
  return (
    <svg
      viewBox="0 0 112 102"
      fill="none"
      aria-hidden="true"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <g className="panda-body">
        <path d="M17 100Q18 61 56 60T95 100" fill="#192e2a" />
        <path d="M33 100Q34 73 56 73T79 100" fill="#fffdf3" />
        <g className="panda-head">
          <g fill="#192e2a">
            <circle cx="23" cy="24" r="15" />
            <circle cx="89" cy="24" r="15" />
          </g>
          <g fill="#425b52">
            <circle cx="23" cy="25" r="8" />
            <circle cx="89" cy="25" r="8" />
          </g>
          <path
            d="M11 56C11 37 25 15 56 15S101 37 101 56C101 73 84 83 56 83S11 73 11 56Z"
            stroke="#192e2a"
            strokeWidth="3"
            fill="#fffdf3"
          />
          <g fill="#192e2a">
            <ellipse
              cx="36"
              cy="49"
              rx="10"
              ry="13"
              transform="rotate(32 36 49)"
            />
            <ellipse
              cx="76"
              cy="49"
              rx="10"
              ry="13"
              transform="rotate(-32 76 49)"
            />
            <path d="M50 57Q56 53 62 57Q61 63 56 63T50 57Z" />
          </g>
          <g className="panda-eyes" fill="#fffdf3">
            <circle cx="38" cy="46" r="3.3" />
            <circle cx="74" cy="46" r="3.3" />
          </g>
          <g className="panda-smile" stroke="#fffdf3" strokeWidth="3">
            <path d="M32 50q5-8 10-1m28 0q5-7 10 1" />
          </g>
          <g fill="#f3a488">
            <ellipse cx="25" cy="63" rx="7" ry="3.5" />
            <ellipse cx="87" cy="63" rx="7" ry="3.5" />
          </g>
          <path
            d="M56 62q0 7-7 4m7-4q0 7 7 4"
            stroke="#192e2a"
            strokeWidth="2.2"
          />
          {role === "teacher" && (
            <g stroke="#192e2a" strokeWidth="2.4">
              <circle cx="37" cy="47" r="16" />
              <circle cx="75" cy="47" r="16" />
              <path d="M53 46q3-3 6 0M21 45l-6-2m76 2 6-2" />
            </g>
          )}
          {role === "student" && (
            <g>
              <path d="M63 66Q79 67 95 78" stroke="#347851" strokeWidth="3" />
              <path
                d="M72 68q5-14 21-12-5 12-21 12m6 2q-10 6-4 17 10-7 4-17"
                fill="#60a867"
              />
            </g>
          )}
          {role === "admin" && (
            <g stroke="#192e2a" strokeWidth="3">
              <path d="M10 50Q11 5 56 5t46 45" strokeWidth="5" />
              <rect x="4" y="40" width="13" height="26" rx="6" fill="#70c3a6" />
              <rect
                x="95"
                y="40"
                width="13"
                height="26"
                rx="6"
                fill="#70c3a6"
              />
              <path d="M102 64q0 12-25 8" />
              <path d="M74 71h5" strokeWidth="7" />
            </g>
          )}
        </g>
        {role === "teacher" && (
          <g stroke="#192e2a" strokeWidth="2.4">
            <path
              d="M13 75Q36 70 56 80Q76 70 99 75L95 102H17Z"
              fill="#fff7d9"
            />
            <path
              d="M10 79Q37 75 56 85Q75 75 102 79L99 105H13Z"
              fill="#3c8c72"
            />
            <path d="M56 85v19" />
            <path d="M71 79v14l5-4 5 3V77" stroke="none" fill="#ffd47f" />
          </g>
        )}
        {role === "admin" && (
          <g>
            <path
              d="M22 104l-4-24q-1-5 5-5h66q6 0 5 5l-4 24"
              fill="#789f94"
              stroke="#192e2a"
              strokeWidth="2.5"
            />
            <path
              d="M51 85l-6 5 6 4m10-9 6 5-6 4"
              stroke="#fffdf3"
              strokeWidth="3"
            />
          </g>
        )}
        <g fill="#192e2a">
          <ellipse
            cx="21"
            cy="91"
            rx="14"
            ry="11"
            transform="rotate(16 21 91)"
          />
          <g className="panda-paw">
            <ellipse
              cx="91"
              cy="91"
              rx="14"
              ry="11"
              transform="rotate(-16 91 91)"
            />
            <g className="panda-pads" fill="#f1b296">
              <ellipse cx="91" cy="93" rx="5.5" ry="4" />
              <circle cx="85" cy="88" r="2" />
              <circle cx="91" cy="85.5" r="2" />
              <circle cx="97" cy="88" r="2" />
            </g>
          </g>
        </g>
      </g>
      <g className="panda-sparkles">
        <path
          d="M56 2C34-10 43-22 51-18L56-14 61-18C69-22 78-10 56 2Z"
          fill="#ef856a"
        />
        <path
          d="M10 4l3 9 8 3-8 3-3 9-3-9-8-3 8-3zm88-13 3 8 7 3-7 3-3 8-3-8-7-3 7-3z"
          fill="#f3b837"
        />
      </g>
    </svg>
  );
}

// Only the mascot updates during a reaction. The lesson never waits for it.
export const Panda = memo(function Panda({
  role,
  ref,
}: {
  role: Role;
  ref?: Ref<PandaHandle>;
}) {
  const [action, setAction] = useState<Action>();
  const stop = useRef<number | undefined>(undefined);
  useEffect(() => () => clearTimeout(stop.current), []);
  function react(next: Action) {
    clearTimeout(stop.current);
    setAction(next);
    stop.current = window.setTimeout(() => setAction(undefined), 860);
  }
  useImperativeHandle(ref, () => ({ cheer: () => react("cheer") }), []);
  return (
    <button
      type="button"
      className="studio-panda"
      data-role={role}
      data-action={action}
      aria-label="Панда"
      title="Paws for a moment!"
      onClick={() => react("wave")}
    >
      <PandaArt role={role} />
    </button>
  );
});
