import { createContext, use } from "react";
import type { PreviewTarget } from "@/features/library/file-preview-modal";

/** One `[n]` mark of an answer: its place among the answer's marks and the numbers of all of them in order. */
export type CitationOccurrence = { index: number; marks: string };

/** UI selection only; content and authority remain in the runtime and readers. */
export const ChatPanelContext = createContext<{
  panelId?: string;
  messageId?: string;
  citationId?: number;
  /** The `[n]` occurrence the panel was opened from, whose verified evidence it shows (#1006). */
  occurrence?: CitationOccurrence;
  artifactId?: string;
  open: (
    messageId: string,
    trigger: HTMLElement,
    citationId?: number,
    occurrence?: CitationOccurrence,
  ) => void;
  /** Opens a chat file in the centered preview modal, as Onyx PreviewModal. */
  previewFile: (target: PreviewTarget, trigger: HTMLElement) => void;
  openArtifact: (messageId: string, artifactId: string, trigger: HTMLElement) => void;
  close: () => void;
}>({ open: () => {}, previewFile: () => {}, openArtifact: () => {}, close: () => {} });

export function useChatFilePanel() {
  return use(ChatPanelContext);
}
