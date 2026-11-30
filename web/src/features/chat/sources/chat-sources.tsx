import {
  lazy,
  Suspense,
  use,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useAuiState } from "@assistant-ui/react";
import { Sources } from "@/components/assistant-ui/elements/sources";
import { ChatSourcePanel } from "./chat-source-panel";
import { citationMarks, type ChatSource } from "./chat-evidence";
import { EvidenceContext, emptySources } from "./chat-evidence-context";
import {
  ChatPanelContext as PanelContext,
  type CitationOccurrence,
} from "@/features/chat/thread/chat-panel-context";
import {
  citesDocuments,
  occurrenceEvidence,
  useCitationEvidence,
  type OccurrenceEvidence,
} from "./chat-citation-evidence";
import type { ChatArtifact } from "@/features/chat/thread/chat-artifacts";
import type { PreviewTarget } from "@/features/library/file-preview";

export { ChatMarkdownLink } from "./chat-citation";

/**
 * The width a conversation needs before the source panel docks beside it: a 25rem panel next to a thread that keeps
 * room to read. A narrower conversation, such as the editor's test chat, opens sources in a sheet over it instead.
 */
const dockedSourcesWidth = 720;

// The file viewers are needed only once a file is opened, so they stay out of the conversation's own code.
const ChatFilePreviewModal = lazy(() =>
  import("@/features/library/file-preview-modal").then((module) => ({
    default: module.ChatFilePreviewModal,
  })),
);

export function ChatSourcesWorkspace({ children }: { children: ReactNode }) {
  const panelId = useId();
  const [selection, setSelection] = useState<{
    messageId?: string;
    citationId?: number;
    /** The `[n]` occurrence the panel was opened from; stepping to another source leaves it. */
    occurrence?: CitationOccurrence;
    artifactId?: string;
  }>();
  const [preview, setPreview] = useState<PreviewTarget>();
  const previewTriggerRef = useRef<HTMLElement>(null);
  const returnFocusRef = useRef<HTMLElement>(null);
  const fallbackFocusRef = useRef<HTMLDivElement>(null);
  const [roomy, setRoomy] = useState(true);
  useEffect(() => {
    const target = fallbackFocusRef.current;
    if (!target) return undefined;
    // A box that is not laid out yet (or never, as in jsdom) measures 0 and keeps the screen's choice.
    const measure = () => {
      const width = target.getBoundingClientRect().width;
      if (width > 0) setRoomy(width >= dockedSourcesWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(target);
    return () => observer.disconnect();
  }, []);
  // Read the selected message from the native runtime so an open panel follows
  // newly committed sources during streaming without copying message state.
  const sources = useAuiState(
    (state) =>
      (state.thread.messages.find((message) => message.id === selection?.messageId)?.metadata.custom
        .sources as ChatSource[] | undefined) ?? emptySources,
  );
  const artifact = useAuiState((state) =>
    (
      state.thread.messages.find((message) => message.id === selection?.messageId)?.metadata.custom
        .artifacts as ChatArtifact[] | undefined
    )?.find((item) => item.id === selection?.artifactId),
  );
  function restoreFocus() {
    const target = returnFocusRef.current?.isConnected
      ? returnFocusRef.current
      : fallbackFocusRef.current;
    target?.focus({ preventScroll: true });
  }
  function close() {
    setSelection(undefined);
    restoreFocus();
  }
  return (
    <PanelContext
      value={{
        panelId,
        messageId: selection?.messageId,
        citationId: selection?.citationId,
        occurrence: selection?.occurrence,
        artifactId: selection?.artifactId,
        open: (messageId, trigger, citationId, occurrence) => {
          returnFocusRef.current = trigger;
          setSelection({ messageId, citationId, occurrence });
        },
        previewFile: (target, trigger) => {
          previewTriggerRef.current = trigger;
          setPreview(target);
        },
        openArtifact: (messageId, artifactId, trigger) => {
          returnFocusRef.current = trigger;
          setSelection({ messageId, artifactId });
        },
        close,
      }}
    >
      <div
        ref={fallbackFocusRef}
        tabIndex={-1}
        className="flex min-h-0 min-w-0 flex-1 outline-none"
      >
        {children}
        {selection && (artifact || (!selection.artifactId && sources.length > 0)) && (
          <OccurrencePanel
            messageId={selection.messageId!}
            occurrence={selection.occurrence}
            citationId={selection.citationId}
            sources={sources}
          >
            {(shown) => (
              <ChatSourcePanel
                id={panelId}
                sources={sources}
                artifact={artifact}
                citationId={shown.citationId}
                evidence={shown.evidence}
                written={shown.written}
                roomy={roomy}
                onSelect={(citationId) =>
                  setSelection({ ...selection, citationId, occurrence: undefined })
                }
                onClose={close}
                restoreFocus={restoreFocus}
              />
            )}
          </OccurrencePanel>
        )}
        {preview && (
          <Suspense fallback={null}>
            <ChatFilePreviewModal
              key={`${preview.source}:${preview.id}`}
              target={preview}
              onClose={() => setPreview(undefined)}
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                const trigger = previewTriggerRef.current;
                (trigger?.isConnected ? trigger : fallbackFocusRef.current)?.focus({
                  preventScroll: true,
                });
              }}
            />
          </Suspense>
        )}
      </div>
    </PanelContext>
  );
}

type ShownSource = { citationId?: number; evidence?: OccurrenceEvidence; written?: number };

/**
 * #1006: the panel opened from an `[n]` occurrence shows that occurrence's verified evidence, read as the answer
 * reads it and updated in place when a check still running settles; evidence found in another source opens that
 * source. Opened from the list or the arrows, nothing is read.
 */
function OccurrencePanel({
  occurrence,
  citationId,
  children,
  ...rest
}: {
  messageId: string;
  occurrence?: CitationOccurrence;
  citationId?: number;
  sources: ChatSource[];
  children: (shown: ShownSource) => ReactNode;
}) {
  if (!occurrence) return <>{children({ citationId })}</>;
  return (
    <OccurrenceEvidencePanel occurrence={occurrence} citationId={citationId} {...rest}>
      {children}
    </OccurrenceEvidencePanel>
  );
}

function OccurrenceEvidencePanel({
  messageId,
  occurrence,
  citationId,
  sources,
  children,
}: {
  messageId: string;
  occurrence: CitationOccurrence;
  citationId?: number;
  sources: ChatSource[];
  children: (shown: ShownSource) => ReactNode;
}) {
  const evidence = useCitationEvidence(messageId);
  const found = occurrenceEvidence(evidence, occurrence.index, occurrence.marks);
  const moved =
    found.state === "found" &&
    found.moved &&
    sources.some((source) => source.citationId === found.sourceCitationId)
      ? found.sourceCitationId
      : undefined;
  return (
    <>
      {children({
        citationId: moved ?? citationId,
        evidence: found,
        written: moved === undefined ? undefined : citationId,
      })}
    </>
  );
}

export function ChatSourcesProvider({ children }: { children: ReactNode }) {
  const messageId = useAuiState((state) => state.message.id);
  const sources = useAuiState(
    (state) => (state.message.metadata.custom.sources as ChatSource[] | undefined) ?? emptySources,
  );
  const finished = useAuiState((state) => state.message.status?.type !== "running");
  const text = useAuiState((state) =>
    state.message.content.map((part) => (part.type === "text" ? part.text : "")).join(""),
  );
  // #1006: a finished answer with a Document citation has its citation check read, for the marks it shows.
  const evidence = useCitationEvidence(messageId, finished && citesDocuments(sources));
  const marks = useMemo(
    () =>
      citationMarks(text)
        .map((mark) => mark.id)
        .join(","),
    [text],
  );
  return (
    <EvidenceContext value={{ messageId, sources, evidence, marks }}>{children}</EvidenceContext>
  );
}

export function ChatSources() {
  const { messageId, sources } = use(EvidenceContext);
  const panel = use(PanelContext);
  const active = panel.messageId === messageId && !panel.artifactId;
  if (!sources.length) return null;
  return (
    <Sources
      count={sources.length}
      sources={sources.map((source) => ({
        url: source.web?.url,
        mediaType: source.mediaType,
        sourceTypes: source.sourceTypes,
      }))}
      aria-expanded={active}
      aria-controls={active ? panel.panelId : undefined}
      onClick={(event) => (active ? panel.close() : panel.open(messageId, event.currentTarget))}
    />
  );
}
