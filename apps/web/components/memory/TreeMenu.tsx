"use client";

import { type ComponentType, type KeyboardEvent, type SVGProps, useLayoutEffect, useRef } from "react";
import type { MenuRequest } from "./MemoryTree";

export interface TreeOption {
  label: string;
  icon?: ComponentType<SVGProps<SVGSVGElement>>;
  run: () => void;
  danger?: boolean;
}

export function TreeMenu({ request, options, close }: { request: MenuRequest; options: TreeOption[]; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const popup = ref.current;
    if (!popup) return;
    const place = () => {
      const box = popup.getBoundingClientRect();
      popup.style.left = Math.max(8, Math.min(request.x, innerWidth - box.width - 8)) + "px";
      // Clear of the bottom row: near the bottom it opens upward.
      const floor = innerHeight - 96;
      popup.style.top = Math.max(8, request.y + box.height > floor ? request.y - box.height : request.y) + "px";
    };
    place();
    // The row it is about stays lit while the menu is open.
    const row = request.trigger.closest(".memory-tree-row") ?? request.trigger;
    row.setAttribute("data-menu", "");
    popup.querySelector("button")?.focus({ preventScroll: true });
    addEventListener("resize", place);
    return () => { removeEventListener("resize", place); row.removeAttribute("data-menu"); };
  }, [request]);
  function key(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      (request.trigger.matches("button") ? request.trigger : request.trigger.querySelector("button"))?.focus();
      return;
    }
    const items = [...event.currentTarget.querySelectorAll("button")];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      items[(index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
    }
  }
  return <div className="memory-menu-layer" onPointerDown={(event) => { if (event.target === event.currentTarget) close(); }}>
    <div className="menu memory-popup" role="menu" aria-label="Note and folder actions" ref={ref} onKeyDown={key} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) close(); }}>
      {options.map((option) => <button type="button" role="menuitem" key={option.label} className={"memory-menu-item" + (option.danger ? " text-danger" : "")} onClick={() => { close(); option.run(); }}>{option.icon && <option.icon width={17} height={17} aria-hidden />}{option.label}</button>)}
    </div>
  </div>;
}

