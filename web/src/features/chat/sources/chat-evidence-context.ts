import { createContext } from "react";
import type { ChatCitationEvidence } from "@/lib/hey-api/types.gen";
import type { ChatSource } from "./chat-evidence";

export const emptySources: ChatSource[] = [];

/**
 * The answer whose sources and citations are being rendered, and what its citation check found (#1006), read once the
 * answer is finished.
 */
export const EvidenceContext = createContext<{
  messageId: string;
  sources: ChatSource[];
  evidence?: ChatCitationEvidence;
  /** The numbers of the answer's marks in order, as `citationMarks` reads its text. */
  marks?: string;
  numbered?: readonly string[];
}>({
  messageId: "",
  sources: emptySources,
});
