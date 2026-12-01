import { useCallback, useEffect, useRef, useState } from "react";

/** Keys that move a page up, and the ones that move it down. */
const UP_KEYS = new Set(["ArrowUp", "PageUp", "Home"]);
const DOWN_KEYS = new Set(["ArrowDown", "PageDown", "End"]);

/** How long after the reader's last move the page still counts as being scrolled. */
const SETTLE_MS = 1_000;

/** One move of the reader: which way, and whether it was the scrollbar dragged. */
export type ReaderMove = { direction: "up" | "down"; dragged: boolean };

/**
 * Tells which way the reader moves a page: the wheel, a finger, a key or the scrollbar dragged. It is read from what
 * the reader does, never from how the page moved: the virtualized transcript moves the page by itself whenever it
 * measures a line above the window, and a new line arriving or a line brought into view moves it as well. Returns
 * what stops the watching.
 */
export function watchReaderScroll(scroller: HTMLElement, onMove: (move: ReaderMove) => void) {
  // A pointer held down while the page scrolls is the scrollbar being dragged; where a finger last was tells which
  // way a touch moves the page.
  let held = false;
  let touchY: number | undefined;
  let last = scroller.scrollTop;
  // Only what moves this page counts: a panel that scrolls on its own takes the wheel first, and a page that fits
  // its window has nowhere to go. The position is not asked: a passive listener runs after the browser has scrolled.
  const movesPage = (target: EventTarget | null) => {
    if (scroller.scrollHeight <= scroller.clientHeight + 1) return false;
    for (
      let at = target instanceof Element ? target : null;
      at && at !== scroller;
      at = at.parentElement
    ) {
      const { overflowY } = getComputedStyle(at);
      if ((overflowY === "auto" || overflowY === "scroll") && at.scrollHeight > at.clientHeight + 1)
        return false;
    }
    return true;
  };
  const onWheel = (event: WheelEvent) => {
    if (event.deltaY === 0 || !movesPage(event.target)) return;
    onMove({ direction: event.deltaY < 0 ? "up" : "down", dragged: false });
  };
  const onKey = (event: KeyboardEvent) => {
    // A key a control took for itself (the player's space bar, a menu's arrows) moves nothing.
    if (event.defaultPrevented) return;
    // In a field the keys move the caret, not the page.
    const field =
      event.target instanceof Element &&
      event.target.closest("input, textarea, select, [contenteditable]");
    if (field) return;
    const space = event.key === " ";
    const up = UP_KEYS.has(event.key) || (space && event.shiftKey);
    const down = DOWN_KEYS.has(event.key) || (space && !event.shiftKey);
    if ((up || down) && movesPage(event.target))
      onMove({ direction: up ? "up" : "down", dragged: false });
  };
  const onTouchMove = (event: TouchEvent) => {
    const y = event.touches[0]?.clientY;
    // A finger moving down drags the page down, back towards what was said earlier.
    if (y !== undefined && touchY !== undefined && y !== touchY && movesPage(event.target))
      onMove({ direction: y > touchY ? "up" : "down", dragged: false });
    touchY = y;
  };
  const onTouchEnd = () => {
    touchY = undefined;
  };
  const onPointerDown = () => {
    held = true;
  };
  const onPointerUp = () => {
    held = false;
  };
  const onScroll = () => {
    const now = scroller.scrollTop;
    if (held && now !== last) onMove({ direction: now < last ? "up" : "down", dragged: true });
    last = now;
  };
  // The document reports its own scrolling on the window, an element on itself.
  const source = scroller === document.documentElement ? window : scroller;
  source.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("wheel", onWheel, { passive: true });
  window.addEventListener("keydown", onKey);
  window.addEventListener("touchmove", onTouchMove, { passive: true });
  window.addEventListener("touchend", onTouchEnd, { passive: true });
  window.addEventListener("pointerdown", onPointerDown, { passive: true });
  window.addEventListener("pointerup", onPointerUp, { passive: true });
  return () => {
    source.removeEventListener("scroll", onScroll);
    window.removeEventListener("wheel", onWheel);
    window.removeEventListener("keydown", onKey);
    window.removeEventListener("touchmove", onTouchMove);
    window.removeEventListener("touchend", onTouchEnd);
    window.removeEventListener("pointerdown", onPointerDown);
    window.removeEventListener("pointerup", onPointerUp);
  };
}

/**
 * How the reader is moving the page: whether the last move went back up, whether they are still moving it, and when
 * they last did. `forward` forgets a move up, as when the reader asks the player for something.
 */
export function useReaderScroll(scroller: HTMLElement | undefined) {
  const [back, setBack] = useState(false);
  const [moving, setMoving] = useState(false);
  const movedAt = useRef(Number.NEGATIVE_INFINITY);
  useEffect(() => {
    if (!scroller) return;
    let settle: ReturnType<typeof setTimeout> | undefined;
    const stop = watchReaderScroll(scroller, ({ direction }) => {
      movedAt.current = performance.now();
      setBack(direction === "up");
      setMoving(true);
      clearTimeout(settle);
      settle = setTimeout(() => setMoving(false), SETTLE_MS);
    });
    return () => {
      stop();
      clearTimeout(settle);
    };
  }, [scroller]);
  const forward = useCallback(() => setBack(false), []);
  return { back, moving, movedAt, forward };
}
