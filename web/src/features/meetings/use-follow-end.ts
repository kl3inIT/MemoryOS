import { useCallback, useRef, useState } from "react";
import { watchReaderScroll } from "./reader-scroll";

/** How close to the end still counts as reading the end, so new lines keep the page following them. */
const FOLLOW_SLACK = 48;

/** The nearest element that scrolls `element` vertically: the page it is read in. */
export function scrollerOf(element: HTMLElement): HTMLElement {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const { overflowY } = getComputedStyle(parent);
    if (overflowY === "auto" || overflowY === "scroll") return parent;
  }
  return document.documentElement;
}

/**
 * Keeps the end of a growing list on screen by scrolling the page it is read in. Scrolling back stops the
 * following, so the reader is never pulled away from what they went back to read, and returning to the end
 * resumes it.
 *
 * Going back is read from what the reader does (the wheel or a finger moving up, a key that moves up, dragging the
 * scrollbar), never from how the page moved: the virtualized list moves the page by itself whenever it measures a
 * line above the window, and a new line arriving in the same frame made that look like the reader going back.
 */
export function useFollowEnd(enabled: boolean) {
  // The scroll and growth handlers read the ref; the state only tells the page to offer the way back.
  const following = useRef(true);
  const [away, setAway] = useState(false);
  const grown = useRef<HTMLElement>(null);
  const follow = useCallback((next: boolean) => {
    following.current = next;
    setAway(!next);
  }, []);

  /** Attached to what grows: it is followed for as long as it is mounted. */
  const grows = useCallback(
    (content: HTMLElement | null) => {
      if (!content || !enabled) return;
      grown.current = content;
      const scroller = scrollerOf(content);
      /** How far the end of the list lies below the bottom of the page's window. */
      const below = () =>
        content.getBoundingClientRect().bottom - scroller.getBoundingClientRect().bottom;
      // Opening the page leaves it where it is; only what is said afterwards moves it.
      let opened = false;
      const observer = new ResizeObserver(() => {
        if (opened && following.current && below() > 0) {
          content.scrollIntoView({ block: "end" });
        }
        opened = true;
      });
      const back = () => {
        if (below() >= FOLLOW_SLACK) follow(false);
      };
      // The reader going back stops the following; dragging the scrollbar only once the end is out of reach.
      const unwatch = watchReaderScroll(scroller, ({ direction, dragged }) => {
        if (direction !== "up") return;
        if (dragged) back();
        else follow(false);
      });
      const onScroll = () => {
        if (below() < FOLLOW_SLACK) follow(true);
      };
      observer.observe(content);
      // The document reports its own scrolling on the window, an element on itself.
      const source = scroller === document.documentElement ? window : scroller;
      source.addEventListener("scroll", onScroll, { passive: true });
      return () => {
        grown.current = null;
        observer.disconnect();
        source.removeEventListener("scroll", onScroll);
        unwatch();
      };
    },
    [enabled, follow],
  );

  /** The reader was taken somewhere else in the list, and stays there. */
  const stop = useCallback(() => follow(false), [follow]);

  /** Back to the end, and following again. */
  const resume = useCallback(() => {
    follow(true);
    grown.current?.scrollIntoView({ block: "end" });
  }, [follow]);

  return { grows, stop, resume, away: enabled && away };
}
