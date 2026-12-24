import { useState } from "react";
export function Panda() {
  const [active, toggle] = useState(false);
  return (
    <div className="cr-mascot">
      {active && <span lang="en">Paws for a moment!</span>}
      <button
        type="button"
        aria-label="Панда"
        aria-pressed={active}
        onClick={() => toggle(!active)}
      >
        <svg viewBox="0 0 94 78" fill="none" aria-hidden="true">
          <g fill="#1e322f">
            <circle cx="19" cy="20" r="12" />
            <circle cx="75" cy="20" r="12" />
          </g>
          <path
            d="M22 74C5 66 8 43 15 30c6-11 17-17 32-17s27 7 33 19c7 14 9 33-6 42z"
            fill="#fffdf3"
            stroke="#1e322f"
            strokeWidth="2.5"
          />
          <g fill="#1e322f">
            <ellipse
              transform="rotate(32 30 42)"
              cx="30"
              cy="42"
              rx="8.5"
              ry="11"
            />
            <ellipse
              transform="rotate(-32 64 42)"
              cx="64"
              cy="42"
              rx="8.5"
              ry="11"
            />
            <path d="M42 47q5-3 10 0 0 5-5 5t-5-5" />
          </g>
          <g fill="#fffdf3">
            <circle cx="32" cy="40" r="2.5" />
            <circle cx="62" cy="40" r="2.5" />
          </g>
          <path
            d="M47 51q-1 6-6 3m6-3q1 6 6 3"
            stroke="#1e322f"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <g fill="#f3b79a">
            <ellipse cx="22" cy="53" rx="5" ry="2.5" />
            <ellipse cx="72" cy="53" rx="5" ry="2.5" />
          </g>
          <path d="M20 78c-1-8 9-16 27-16s29 9 28 16" fill="#fffdf3" />
          <g fill="#1e322f">
            <ellipse cx="21" cy="72" rx="13" ry="10" />
            <ellipse cx="73" cy="72" rx="13" ry="10" />
          </g>
          <path d="M53 51q12 4 18 12" stroke="#55915a" strokeWidth="2" />
          <path
            d="M58 53q5-9 16-6-6 9-16 6m4 3q-7 5-2 12 6-7 2-12"
            fill="#55915a"
          />
        </svg>
      </button>
    </div>
  );
}
