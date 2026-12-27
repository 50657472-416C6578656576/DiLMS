/** A small studio vignette. Everything stays local, including typography. */
export function Illustration({ mascot = true }: { mascot?: boolean }) {
  return (
    <svg
      className="studio-art"
      aria-hidden="true"
      viewBox="0 0 430 285"
      fill="none"
    >
      <g strokeLinecap="round" strokeLinejoin="round">
        <g stroke="#86bfa7" strokeWidth="1.5">
          <path
            strokeDasharray="4 7"
            d="M22 116c-14-55 86-47 60-7-21 32-51-13-2-22C165 72 105 0 205 17"
          />
          <path d="m348 86 5-9m4 20 9-5M148 30l-5-8m-7 14-7-3" />
        </g>
        <g
          transform="translate(193 0) rotate(7)"
          stroke="#123d34"
          strokeWidth="1.6"
        >
          <path fill="#f3ce72" d="M0 20 50 0 31 34l-8-10L10 34l3-12z" />
          <path fill="#fae8a7" d="M0 20 50 0 13 22z" />
          <path fill="#e1ae47" d="M10 34l40-34-37 22z" />
        </g>
        <path d="M310 68q26-66 83-38-16 51-83 38" fill="#489772" />
        <path
          d="M321 65q19-19 53-30m-20 8l13 6m-20-3 5-12"
          stroke="#15493f"
          strokeWidth="2"
        />
        <path
          d="M330 115q-6-38 15-54M330 165q-8-41 27-48"
          stroke="#92c69a"
          strokeWidth="2"
        />
        <path d="M340 126q8-30 54-22-9 36-54 22" fill="#b0d6a1" />
        <path d="M347 122q7-7 38-15" stroke="#356953" strokeWidth="1.5" />
        <path
          fill="#102f29"
          opacity=".56"
          d="M20 249c0-16 106-28 203-28 117 0 197 11 197 28s-88 30-197 30S20 264 20 249"
        />
        {mascot ? (
          <g transform="translate(118 34)">
            <g fill="#152920">
              <circle cx="36" cy="40" r="26" />
              <circle cx="145" cy="40" r="26" />
              <path d="M19 150c0-56 17-62 72-62 52 0 80 37 74 75l-50 37H55z" />
            </g>
            <path
              d="M27 117C-2 73 43 23 90 23c59 0 97 55 71 94-24 34-108 33-134 0Z"
              fill="#fffdf3"
              stroke="#152920"
              strokeWidth="3"
            />
            <g fill="#142721">
              <ellipse
                cx="57"
                cy="84"
                rx="15"
                ry="20"
                transform="rotate(32 57 84)"
              />
              <ellipse
                cx="125"
                cy="84"
                rx="15"
                ry="20"
                transform="rotate(-32 125 84)"
              />
              <path d="M81 91q9-6 19 0-1 8-10 8t-9-8" />
            </g>
            <g stroke="#142721" strokeWidth="3" fill="none">
              <path d="M90 99q0 12-10 8m10-8q0 12 10 8" />
              <path d="M85 78q5-4 12 0" />
              <circle cx="61" cy="79" r="25" />
              <circle cx="121" cy="79" r="25" />
            </g>
            <circle cx="60" cy="81" r="5" fill="#fffaf4" />
            <circle cx="123" cy="81" r="5" fill="#fffaf4" />
            <g fill="#eaa990">
              <ellipse cx="40" cy="106" rx="10" ry="5" />
              <ellipse cx="141" cy="106" rx="10" ry="5" />
            </g>
            <path d="M99 100q22 9 40 27" stroke="#62a76c" strokeWidth="3" />
            <path
              d="M115 108q6-15 25-8-11 13-25 8m6 6q14 2 11 18-13-3-11-18"
              fill="#62a76c"
            />
          </g>
        ) : (
          <g transform="translate(120 71) rotate(-8)">
            <path
              d="M12 0h148q12 0 12 12v55q0 11-11 11H69L38 98l3-20H12Q0 78 0 66V12Q0 0 12 0Z"
              fill="#f5d274"
            />
            <text
              x="86"
              y="52"
              textAnchor="middle"
              fill="#13392f"
              fontFamily="Georgia, serif"
              fontSize="39"
              fontStyle="italic"
            >
              Hello!
            </text>
          </g>
        )}
        <g stroke="#112f29" strokeWidth="2">
          <path
            d="m96 164-12 77q53-3 124 23 66-22 135-19l-15-81q-58-9-119 12-60-20-113-12z"
            fill="#c6a567"
          />
          <path
            d="m103 155-11 79q63-1 116 23 59-21 127-19l-14-83q-59-7-112 14-62-23-106-14z"
            fill="#f4ead1"
          />
          <path
            d="m108 148-7 77q54-2 107 24 61-23 119-19l-12-82q-54-9-106 15-59-24-101-15z"
            fill="#fff9e8"
          />
          <path d="M209 165v82" stroke="#d1bb94" />
        </g>
        <path
          d="M222 212q46-14 80-11m-78 24q43-14 80-11M116 203q36 1 77 19m-76-5q37 1 76 18"
          stroke="#b8cbac"
          strokeWidth="2"
        />
        <text
          x="134"
          y="184"
          transform="rotate(9 134 184)"
          fontFamily="Georgia,serif"
          fontSize="25"
          fontStyle="italic"
          fill="#174338"
        >
          A b c
        </text>
        <text
          x="229"
          y="188"
          transform="rotate(-8 229 188)"
          fontFamily="Georgia,serif"
          fontSize="23"
          fontStyle="italic"
          fill="#174338"
        >
          Hello!
        </text>
        <path d="m282 225 4 33-9-4-10 8-3-33z" fill="#e89c7e" />
        {mascot && (
          <g fill="#192d25">
            <ellipse
              cx="110"
              cy="158"
              rx="27"
              ry="16"
              transform="rotate(28 110 158)"
            />
            <ellipse
              cx="313"
              cy="161"
              rx="27"
              ry="16"
              transform="rotate(-28 313 161)"
            />
          </g>
        )}
        <g stroke="#11362d" strokeWidth="2">
          <path
            d="M41 204q-25-10-25 12 0 19 28 17"
            stroke="#ef9b77"
            strokeWidth="8"
          />
          <path
            d="M34 195h54l-3 38q-1 14-13 14H52q-12 0-14-12z"
            fill="#ef9b77"
          />
          <ellipse cx="61" cy="195" rx="27" ry="6" fill="#fac5a4" />
          <path d="M46 196q16-5 30 0-9 4-30 0z" fill="#573e2f" />
        </g>
        <path
          d="M52 177q-7-8 0-17t0-17m14 36q-5-5 2-14t0-15"
          stroke="#e9e9c9"
          strokeWidth="2"
        />
        <g fill="#ffda83">
          <path d="m107 43 3 10 11 4-11 4-3 11-4-11-11-4 11-4z" />
          <path d="m376 137 3 10 10 4-10 3-3 11-4-11-11-3 11-4z" />
          <circle cx="70" cy="45" r="3" />
          <circle cx="302" cy="27" r="3" />
        </g>
      </g>
    </svg>
  );
}
