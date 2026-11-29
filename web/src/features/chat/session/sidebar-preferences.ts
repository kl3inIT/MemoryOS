import { useEffect, useState } from "react";

/**
 * One of a few choices, remembered per browser as LobeHub keeps its sidebar's state. Storage may be blocked or
 * cleared, or hold a value from elsewhere; the fallback is then used and a change holds for the page.
 */
function useStoredChoice<const T extends string>(
  storageKey: string,
  choices: readonly T[],
  fallback: T,
) {
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = window.localStorage.getItem(storageKey);
      return choices.find((choice) => choice === stored) ?? fallback;
    } catch {
      return fallback;
    }
  });
  const change = (next: T) => {
    setValue(next);
    try {
      window.localStorage.setItem(storageKey, next);
    } catch {
      // Storage may be blocked; the choice still holds for this page.
    }
  };
  return [value, change] as const;
}

const SECTION_STATES = ["open", "closed"] as const;

/** Whether a home sidebar section is open, as LobeHub's sidebar remembers each section; it starts open. */
export function useSidebarSectionOpen(storageKey: string) {
  const [state, setState] = useStoredChoice(storageKey, SECTION_STATES, "open");
  return [state === "open", (open: boolean) => setState(open ? "open" : "closed")] as const;
}

/** The row counts the assistants section offers: three, then LobeHub's agent page sizes. */
export const ASSISTANT_ROW_LIMITS = [3, 5, 10, 15, 20] as const;
export type AssistantRowLimit = (typeof ASSISTANT_ROW_LIMITS)[number];
const ROW_LIMIT_CHOICES = ["3", "5", "10", "15", "20"] as const;

/** How many assistants the home sidebar lists before "Xem thêm"; three, so the sections below stay in view. */
export function useAssistantRowLimit(storageKey: string) {
  const [limit, setLimit] = useStoredChoice(storageKey, ROW_LIMIT_CHOICES, "3");
  return [
    Number(limit) as AssistantRowLimit,
    (next: AssistantRowLimit) => setLimit(`${next}` as const),
  ] as const;
}

const OPEN_PROJECTS_KEY = "memoryos:chat-open-projects";

/** Reads the remembered open projects; anything but a list of ids is ignored. */
function readOpenProjects(): ReadonlySet<string> {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(OPEN_PROJECTS_KEY) ?? "[]");
    return new Set(Array.isArray(stored) ? stored.filter((each) => typeof each === "string") : []);
  } catch {
    return new Set();
  }
}

/**
 * The projects open in the home sidebar, remembered per browser as the sections are. The home sidebar unmounts when
 * an assistant's sidebar or the rail replaces it and on a reload, and a person's open projects stay open across them.
 */
export function useOpenProjects() {
  const [open, setOpen] = useState(readOpenProjects);
  useEffect(() => {
    try {
      window.localStorage.setItem(OPEN_PROJECTS_KEY, JSON.stringify([...open]));
    } catch {
      // Storage may be blocked; the choice still holds for this page.
    }
  }, [open]);
  return [open, setOpen] as const;
}
