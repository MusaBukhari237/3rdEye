"use client";

import { useCallback, useEffect, useRef } from "react";

/**
 * Runs a blur handler only after the tap that moved focus has landed. Redrawing during
 * the tap could move the button being pressed, and the press would be lost.
 */
export function useAfterTap() {
  const held = useRef(false);

  useEffect(() => {
    const down = () => (held.current = true);
    const up = () => (held.current = false);
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
    };
  }, []);

  return useCallback((run: () => void) => {
    // A timeout runs after the click event, which follows pointerup in the same task.
    if (!held.current) return void setTimeout(run, 0);
    const released = () => {
      window.removeEventListener("pointerup", released, true);
      window.removeEventListener("pointercancel", released, true);
      setTimeout(run, 0);
    };
    window.addEventListener("pointerup", released, true);
    window.addEventListener("pointercancel", released, true);
  }, []);
}
