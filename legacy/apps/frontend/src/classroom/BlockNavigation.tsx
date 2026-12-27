import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { ChevronDown } from "lucide-react";
import type { Block } from "../types";
import { kinds } from "./common";

export const blockAnchor = (id: number) => "lesson-block-" + id;

function description(block: Block, index: number) {
  const prompt = (block.prompt || block.filename).replace(/\s+/g, " ").trim();
  const excerpt = prompt.length > 54 ? prompt.slice(0, 53) + "…" : prompt;
  return [index + 1, kinds[block.kind], !block.visible && "Скрыт", excerpt]
    .filter(Boolean)
    .join(" · ");
}

function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
  const { currentTarget: row, target, key } = event;
  if (!(target instanceof HTMLButtonElement)) return;
  const destination = {
    ArrowLeft: target.previousElementSibling ?? row.lastElementChild,
    ArrowRight: target.nextElementSibling ?? row.firstElementChild,
    Home: row.firstElementChild,
    End: row.lastElementChild,
  }[key];
  if (destination instanceof HTMLButtonElement) {
    event.preventDefault();
    destination.focus();
  }
}

export function BlockNavigation({ blocks }: { blocks: Block[] }) {
  const strip = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(blockAnchor(blocks[0].id));
  const [cursor, setCursor] = useState<string>();
  const landedAt = useRef<number | null>(null);
  const order = blocks.map((b) => blockAnchor(b.id)).join(" ");

  function jump(id: number) {
    // The URL hash belongs to the router. Keep mounted editors and drafts intact.
    const card = document.getElementById(blockAnchor(id));
    if (!card) return;
    card.focus({ preventScroll: true });
    card.scrollIntoView({ block: "start" });
    // Several short blocks may share the same final scroll position.
    landedAt.current = window.scrollY;
    setCurrent(card.id);
  }

  useLayoutEffect(() => {
    const cards = order.split(" ").map((id) => document.getElementById(id)!);
    const offset = parseFloat(getComputedStyle(cards[0]).scrollMarginTop);
    function sync() {
      if (landedAt.current === window.scrollY) return;
      landedAt.current = null;
      // Find the first card below the sticky strip without measuring every block.
      let first = 0;
      let last = cards.length - 1;
      while (first < last) {
        const mid = Math.floor((first + last) / 2);
        if (cards[mid].getBoundingClientRect().bottom <= offset)
          first = mid + 1;
        else last = mid;
      }
      setCurrent(cards[first].id);
    }
    landedAt.current = null;
    sync();
    const resize = new ResizeObserver(sync);
    cards.forEach((card) => resize.observe(card));
    window.addEventListener("scroll", sync, { passive: true });
    return () => {
      resize.disconnect();
      window.removeEventListener("scroll", sync);
    };
  }, [order]);

  useLayoutEffect(() => {
    const row = strip.current;
    const active = row?.querySelector<HTMLButtonElement>(
      'button[tabindex="0"]',
    );
    if (!row || !active) return;
    const reveal = () => {
      const left = active.offsetLeft;
      const right = left + active.offsetWidth;
      if (left < row.scrollLeft) row.scrollLeft = left;
      else if (right > row.scrollLeft + row.clientWidth)
        row.scrollLeft = right - row.clientWidth;
    };
    reveal();
    const resize = new ResizeObserver(reveal);
    resize.observe(row);
    return () => resize.disconnect();
  }, [current, cursor, order]);

  const labels = blocks.map(description);
  const tabStop =
    cursor && blocks.some((b) => blockAnchor(b.id) === cursor)
      ? cursor
      : current;
  return (
    <nav className="cr-jump" aria-label="Блоки урока">
      <div className="cr-jump-menu">
        <select
          aria-label="Перейти к блоку"
          value=""
          onKeyDown={(event) => {
            // Some browsers commit the first option immediately on ArrowDown.
            if (
              (event.key === "ArrowDown" || event.key === "ArrowUp") &&
              event.currentTarget.showPicker
            ) {
              event.currentTarget.showPicker();
              event.preventDefault();
            }
          }}
          onChange={(event) => jump(Number(event.target.value))}
        >
          <option value="" disabled hidden>
            Блоки
          </option>
          {blocks.map((b, i) => (
            <option key={b.id} value={b.id}>
              {labels[i]}
            </option>
          ))}
        </select>
        <ChevronDown size={15} aria-hidden="true" />
      </div>
      <div
        className="cr-jump-strip"
        ref={strip}
        role="toolbar"
        aria-label="Номера блоков"
        onKeyDown={moveFocus}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget))
            setCursor(undefined);
        }}
      >
        {blocks.map((b, i) => (
          <button
            type="button"
            key={b.id}
            title={labels[i]}
            tabIndex={tabStop === blockAnchor(b.id) ? 0 : -1}
            onFocus={() => setCursor(blockAnchor(b.id))}
            aria-label={"Блок " + (i + 1)}
            aria-controls={blockAnchor(b.id)}
            aria-current={
              current === blockAnchor(b.id) ? "location" : undefined
            }
            className={b.visible ? undefined : "cr-jump-hidden"}
            onClick={() => jump(b.id)}
          >
            {i + 1}
          </button>
        ))}
      </div>
    </nav>
  );
}
