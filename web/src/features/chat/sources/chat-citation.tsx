import { useAppTranslation } from "@/i18n/use-app-translation";
import { use, useState, type ComponentProps, type ReactNode } from "react";
import { ArrowUpRight } from "lucide-react";
import { InlineCitation } from "@/components/assistant-ui/elements/inline-citation";
import { SourceIcon } from "@/components/assistant-ui/elements/source-icon";
import { DocumentSourceIcon } from "@/features/documents/document-source-icon";
import { DocumentMeta } from "@/features/documents/provider-link";
import {
  ChatPanelContext as PanelContext,
  type CitationOccurrence,
} from "@/features/chat/thread/chat-panel-context";
import { fileArtifactUrl } from "@/features/library/content-urls";
import type { ChatSource } from "./chat-evidence";
import { occurrenceEvidence, type OccurrenceEvidence } from "./chat-citation-evidence";
import { EvidenceContext } from "./chat-evidence-context";
import { SourceExcerpt } from "./chat-source-excerpt";
import { sourceLocationLabels, webDisplayUrl } from "./chat-source-meta";

function Citation({
  source,
  occurrence,
  evidence,
  written,
}: {
  source: ChatSource;
  occurrence?: CitationOccurrence;
  /** What this occurrence's check found (#1006); its evidence is quoted in the hover card. */
  evidence: OccurrenceEvidence;
  /** The number the answer wrote, when the evidence is in another source than that one. */
  written?: number;
}) {
  const ui = useAppTranslation();

  const [open, setOpen] = useState(false);
  const { messageId } = use(EvidenceContext);
  const panel = use(PanelContext);
  // The panel names the number the answer wrote; an occurrence opened from its mark is the one marked active.
  const active =
    panel.messageId === messageId &&
    panel.citationId === (written ?? source.citationId) &&
    (panel.occurrence === undefined || panel.occurrence.index === occurrence?.index);
  const webHost = source.web ? new URL(source.web.url).hostname.replace(/^www\./, "") : undefined;
  const icon = webHost ? (
    <SourceIcon domain={webHost} fallback="none" />
  ) : (
    <DocumentSourceIcon
      size="xs"
      mediaType={source.mediaType}
      filename={source.title}
      sourceTypes={source.sourceTypes}
    />
  );
  return (
    <InlineCitation
      open={open}
      onOpenChange={setOpen}
      aria-label={ui("Mở nguồn {{v1}}: {{v2}}", { v1: source.citationId, v2: source.title })}
      aria-current={active || undefined}
      className={active ? "border-border-strong bg-surface-sunken text-content-primary" : undefined}
      onClick={(event) => {
        setOpen(false);
        panel.open(messageId, event.currentTarget, written ?? source.citationId, occurrence);
      }}
      icon={icon}
      preview={
        <>
          <div className="flex min-w-0 items-start gap-3">
            {source.web ? (
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-surface-subtle">
                <SourceIcon domain={webHost!} />
              </span>
            ) : (
              <DocumentSourceIcon
                mediaType={source.mediaType}
                filename={source.title}
                sourceTypes={source.sourceTypes}
              />
            )}
            <div className="min-w-0 flex-1">
              <p
                className="line-clamp-2 text-sm leading-5 font-medium break-words"
                title={source.title}
              >
                {source.title}
              </p>
              <p className="mt-0.5 text-xs leading-5 break-words text-content-muted">
                {source.web ? (
                  ui("Web · Nguồn {{number}}", { number: source.citationId })
                ) : (
                  <DocumentMeta
                    lead={[ui("Nguồn {{number}}", { number: source.citationId })]}
                    trail={sourceLocationLabels(source, ui)}
                    mediaType={source.mediaType}
                    sourceTypes={source.sourceTypes}
                    providerUrl={source.providerUrl}
                    title={source.title}
                  />
                )}
              </p>
              {source.web ? (
                <a
                  href={source.web.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={source.web.url}
                  data-slot="source-url"
                  className="mt-0.5 flex min-w-0 items-center gap-0.5 rounded-sm text-xs leading-5 text-content-secondary underline decoration-border-default underline-offset-4 hover:text-content-primary hover:decoration-current focus-visible:ring-3 focus-visible:ring-focus-ring/30 focus-visible:outline-hidden"
                >
                  <span className="truncate">{webDisplayUrl(source.web.url)}</span>
                  <ArrowUpRight className="size-3 shrink-0" aria-hidden="true" />
                </a>
              ) : null}
            </div>
          </div>
          {written !== undefined ? (
            <p className="mt-2 text-xs leading-5 text-content-muted">
              {ui("Câu trả lời ghi là nguồn {{number}}", { number: written })}
            </p>
          ) : null}
          <SourceExcerpt source={source} evidence={evidence} className="mt-3 line-clamp-4" quote />
        </>
      }
    >
      <span className="font-semibold tabular-nums">{source.citationId}</span>
      {/* Web chips name the site, like AI Elements' hostname badge; the hover card keeps the page title. */}
      <span className="text-current/70"> · {webHost ?? source.title}</span>
    </InlineCitation>
  );
}

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  return "file";
}

// Onyx extractChatImageFileId: a generated file linked under an image file name is shown in the answer itself,
// for the types its content route serves inline.
const INLINE_IMAGE = /\.(png|jpe?g|webp)$/i;

export function ChatMarkdownLink({ href, children }: ComponentProps<"a">) {
  const ui = useAppTranslation();
  const { sources, evidence, marks } = use(EvidenceContext);
  const panel = use(PanelContext);
  // `#citation-n-k`: the k-th mark of the answer (`numberCitationMarks`); a mark rendered without its place has none.
  const citation = /^#citation-(\d{1,2})(?:-(\d{1,4}))?$/.exec(href ?? "");
  if (citation) {
    const cited = sources.find((item) => item.citationId === Number(citation[1]));
    if (!cited) return <span>{children}</span>;
    const occurrence =
      citation[2] !== undefined && marks !== undefined
        ? { index: Number(citation[2]), marks }
        : undefined;
    const found = occurrence
      ? occurrenceEvidence(evidence, occurrence.index, occurrence.marks)
      : { state: "none" as const };
    // #1006: evidence found only in another source of the turn: this occurrence shows and opens that source.
    const moved =
      found.state === "found" && found.moved
        ? sources.find((item) => item.citationId === found.sourceCitationId)
        : undefined;
    return (
      <Citation
        source={moved ?? cited}
        occurrence={occurrence}
        evidence={found}
        written={moved ? cited.citationId : undefined}
      />
    );
  }
  // Files that run_python generated are ours and are served from this origin; everything else
  // relative is model-written text, not a link.
  const generatedId = /^\/api\/chat\/file-artifacts\/([0-9a-fA-F-]{36})\/content$/.exec(
    href ?? "",
  )?.[1];
  if (generatedId) {
    const filename = typeof children === "string" ? children : textOf(children);
    const target = { source: "generated" as const, id: generatedId, filename };
    if (INLINE_IMAGE.test(filename.trim()))
      return (
        <button
          type="button"
          data-slot="generated-image"
          aria-haspopup="dialog"
          aria-label={ui("Xem trước {{file}}", { file: filename })}
          onClick={(event) => panel.previewFile(target, event.currentTarget)}
          className="my-2 block max-w-full cursor-zoom-in overflow-hidden rounded-lg border border-border-subtle bg-surface-document focus-visible:ring-3 focus-visible:ring-focus-ring/30 focus-visible:outline-hidden"
        >
          <img
            src={fileArtifactUrl(generatedId)}
            alt={filename}
            loading="lazy"
            className="max-h-96 w-auto max-w-full object-contain"
          />
        </button>
      );
    return (
      // Onyx MemoizedTextComponents: a link to a chat file opens the preview instead of downloading.
      <button
        type="button"
        data-slot="generated-file"
        aria-haspopup="dialog"
        onClick={(event) => panel.previewFile(target, event.currentTarget)}
        className="inline cursor-pointer text-primary underline underline-offset-2"
      >
        {children}
      </button>
    );
  }
  if (!href || !/^https?:\/\//i.test(href)) return <span>{children}</span>;
  const domain = new URL(href).hostname.replace(/^www\./, "");
  // Only hostnames of this answer's Web sources may reach the favicon service; other links,
  // possibly internal hosts written by the model, show the letter fallback.
  const webSource = sources.some(
    (source) => source.web && new URL(source.web.url).hostname.replace(/^www\./, "") === domain,
  );
  const label = typeof children === "string" && children !== href ? children : domain;
  // Inline URL source chip adapted from the assistant-ui Sources element (outline, sm).
  return (
    <a
      data-slot="source"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={href}
      className="mx-0.5 inline-flex max-w-64 items-center gap-1.5 rounded-md border border-border-default px-1.5 py-0.5 align-middle text-xs text-content-secondary no-underline transition-colors hover:bg-surface-sunken hover:text-content-primary"
    >
      <SourceIcon domain={domain} brand={webSource} />
      <span data-slot="source-title" className="truncate">
        {label}
      </span>
    </a>
  );
}
