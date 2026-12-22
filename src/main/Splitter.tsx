import { useState, type PointerEvent } from "react";

/** A width that is remembered between visits. */
export function useWidth(name: string, initial: number, min: number, max: number) {
  const key = `width:${name}`;
  const clamp = (width: number) => Math.min(max, Math.max(min, width));
  const [width, setWidth] = useState(() => clamp(Number(localStorage.getItem(key)) || initial));
  return {
    width,
    resize(by: number) {
      const next = clamp(width + by);
      setWidth(next);
      localStorage.setItem(key, String(next));
    },
  };
}

/** The draggable line between two panes. */
export function Splitter({ label, onResize }: { label: string; onResize: (by: number) => void }) {
  const follow = (event: PointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId) && event.movementX) onResize(event.movementX);
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      tabIndex={0}
      onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
      onPointerMove={follow}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") onResize(-16);
        if (event.key === "ArrowRight") onResize(16);
      }}
      className="relative z-10 -mx-1 w-2 shrink-0 cursor-col-resize outline-none after:absolute after:inset-y-0 after:left-1/2 after:w-px hover:after:bg-accent focus-visible:after:bg-accent"
    />
  );
}
