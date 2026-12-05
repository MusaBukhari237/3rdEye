"use client";

import { useEffect, useRef } from "react";

const LEFT = "M278 66C172 130 124 190 124 256s48 126 110 176";
const RIGHT = "M234 446c106-64 154-124 154-190S340 130 278 80";
/** How far the pupil travels, in the drawing's own units. */
const REACH = 40;

/** The mark, alive: it looks at the pointer, drifts when there is none, and blinks now and then. */
export function Eye({ className = "", closed = false, pulse = false }: { className?: string; closed?: boolean; pulse?: boolean }) {
  const root = useRef<SVGSVGElement>(null);
  const pupil = useRef<SVGGElement>(null);

  useEffect(() => {
    const element = root.current;
    const look = pupil.current;
    if (!element || !look || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let target = { x: 0, y: 0 };
    const at = { x: 0, y: 0 };
    let moved = 0;
    let frame = 0;
    const point = (event: PointerEvent) => {
      const box = element.getBoundingClientRect();
      const dx = event.clientX - (box.left + box.width / 2);
      const dy = event.clientY - (box.top + box.height / 2);
      const far = Math.hypot(dx, dy) || 1;
      const pull = Math.min(1, far / (box.width * 1.4)) * REACH;
      target = { x: (dx / far) * pull, y: (dy / far) * pull };
      moved = performance.now();
    };
    const draw = (time: number) => {
      if (time - moved > 2_500) target = { x: Math.sin(time / 1_700) * REACH * 0.5, y: Math.cos(time / 2_300) * REACH * 0.4 };
      at.x += (target.x - at.x) * 0.09;
      at.y += (target.y - at.y) * 0.09;
      look.style.transform = `translate(${at.x}px, ${at.y}px)`;
      frame = requestAnimationFrame(draw);
    };
    window.addEventListener("pointermove", point, { passive: true });
    frame = requestAnimationFrame(draw);
    return () => {
      window.removeEventListener("pointermove", point);
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <svg ref={root} viewBox="0 0 512 512" className={`eye ${className}`} data-closed={closed ? "" : undefined} data-pulse={pulse ? "" : undefined} aria-hidden="true">
      <defs>
        <linearGradient id="eye-l" x1="256" y1="60" x2="120" y2="452" gradientUnits="userSpaceOnUse">
          <stop stopColor="#35e0f5" />
          <stop offset=".55" stopColor="#2f6bff" />
          <stop offset="1" stopColor="#1636d8" />
        </linearGradient>
        <linearGradient id="eye-r" x1="256" y1="452" x2="392" y2="60" gradientUnits="userSpaceOnUse">
          <stop stopColor="#35e0f5" />
          <stop offset=".55" stopColor="#2f6bff" />
          <stop offset="1" stopColor="#1636d8" />
        </linearGradient>
        <radialGradient id="eye-p" cx="38%" cy="32%" r="75%">
          <stop stopColor="#f1ffa8" />
          <stop offset=".45" stopColor="#d2ff3a" />
          <stop offset="1" stopColor="#8fc400" />
        </radialGradient>
      </defs>
      <g className="eye-lids" fill="none" strokeWidth="54" strokeLinecap="round">
        <path d={LEFT} stroke="url(#eye-l)" />
        <path d={RIGHT} stroke="url(#eye-r)" />
      </g>
      <g className="eye-pupil">
        <g ref={pupil}>
          <circle cx="256" cy="256" r="60" fill="url(#eye-p)" />
        </g>
      </g>
    </svg>
  );
}
