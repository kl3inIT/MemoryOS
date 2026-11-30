"use client";

import {
  type CodeHeaderProps,
  escapeCurrencyDollars,
  normalizeMathDelimiters,
  StreamdownTextPrimitive,
  type StreamdownTextComponents,
  useIsStreamdownCodeBlock,
} from "@assistant-ui/react-streamdown";
import {
  type Components,
  defaultRehypePlugins,
  defaultRemarkPlugins,
  type StreamdownProps,
} from "streamdown";
import { createMathPlugin } from "@streamdown/math";
import "katex/dist/katex.min.css";
import { type ComponentProps, memo, useEffect, useMemo, useRef, useState } from "react";
import type { TextMessagePartProps } from "@assistant-ui/react";
import { CheckIcon, CopyIcon } from "lucide-react";

import { IconButton } from "@/components/ui/icon-button";
import { cn } from "@/lib/utils";
import { useTranslation } from "react-i18next";
import { SyntaxHighlighter, MermaidDiagram } from "./code-renderers.aui";

const languageRenderers = { mermaid: { SyntaxHighlighter: MermaidDiagram } };

// StreamdownTextComponents' index signature rejects the typed CodeHeader/SyntaxHighlighter slots it documents.
type MarkdownComponents = Partial<Record<string, unknown>>;

type MarkdownTextProps = Partial<TextMessagePartProps> & {
  components?: MarkdownComponents;
  remarkPlugins?: StreamdownProps["remarkPlugins"];
  /** Rewrites the whole text before it is cut into blocks, such as numbering an answer's citation marks. */
  rewrite?: (text: string) => string;
};

const baseRemarkPlugins = Object.values(defaultRemarkPlugins);
// As Onyx (remark-math with single-dollar math, rehype-katex): models write \(...\) and \[...\], so delimiters are
// normalized to dollars first, and currency such as $5 is escaped so it is not read as math.
const plugins = { math: createMathPlugin({ singleDollarTextMath: true }) };
const preprocess = (text: string) => escapeCurrencyDollars(normalizeMathDelimiters(text));
// Streamdown's defaults add rehype-raw; model text never renders raw HTML, as react-markdown did.
const rehypePlugins = [defaultRehypePlugins.sanitize!, defaultRehypePlugins.harden!];

const useShallowStable = <T extends Record<string, unknown> | undefined>(value: T): T => {
  const ref = useRef(value);
  if (value !== ref.current) {
    const prev = ref.current;
    const stable =
      value !== undefined &&
      prev !== undefined &&
      Object.keys(prev).length === Object.keys(value).length &&
      Object.keys(value).every((key) => prev[key] === value[key]);
    if (!stable) ref.current = value;
  }
  return ref.current;
};

function MarkdownTextImpl({ components, remarkPlugins = [], rewrite }: MarkdownTextProps) {
  const stableComponents = useShallowStable(components);
  const markdownComponents = useMemo(() => {
    if (!stableComponents) return defaultComponents;
    return { ...defaultComponents, ...stableComponents };
  }, [stableComponents]);
  const remark = useMemo(() => [...baseRemarkPlugins, ...(remarkPlugins ?? [])], [remarkPlugins]);
  const prepared = useMemo(
    () => (rewrite ? (text: string) => preprocess(rewrite(text)) : preprocess),
    [rewrite],
  );

  // Block-aware streaming (Streamdown): finished blocks keep their parsed tree and only the growing block is parsed
  // again, as Onyx renders without a per-frame typewriter; re-parsing the whole message on every smoothed frame froze
  // long answers for seconds on slower machines.
  return (
    <StreamdownTextPrimitive
      remarkPlugins={remark}
      rehypePlugins={rehypePlugins}
      plugins={plugins}
      preprocess={prepared}
      // Streamdown spaces its top-level blocks; a code header and its body are two siblings of one block.
      containerClassName="aui-md [&_.aui-code-header-root+*]:!mt-0"
      components={markdownComponents as StreamdownTextComponents}
      componentsByLanguage={languageRenderers}
      controls={false}
      lineNumbers={false}
      smooth={false}
      defer
    />
  );
}

export const MarkdownText = memo(MarkdownTextImpl);

function CodeHeader({ language, code }: CodeHeaderProps) {
  const { t } = useTranslation("renderers");
  const [isCopied, setCopied] = useState(false);
  useEffect(() => {
    if (!isCopied) return undefined;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [isCopied]);
  const onCopy = async () => {
    if (!code || isCopied) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="aui-code-header-root mt-3 flex items-center justify-between rounded-t-xl border border-b-0 border-border/50 bg-muted/50 px-3.5 py-1.5 text-xs">
      <span className="aui-code-header-language font-medium text-muted-foreground lowercase">
        {language}
      </span>
      <IconButton
        aria-label={t("copyCode")}
        title={isCopied ? t("copied") : t("copyCode")}
        prominence="internal"
        size="sm"
        onClick={() => void onCopy()}
      >
        {!isCopied && <CopyIcon className="animate-in duration-150 zoom-in-75 fade-in" />}
        {isCopied && <CheckIcon className="animate-in duration-200 ease-out zoom-in-50 fade-in" />}
      </IconButton>
    </div>
  );
}

// The code-fence adapter synthesizes pre props through a callback ref. Its AST
// node may lag behind children during deferred rendering, so a node-only memo
// comparison can retain a truncated code block after the final chunk.
function Pre({ className, node: _node, ...props }: ComponentProps<"pre"> & { node?: unknown }) {
  return (
    <pre
      className={cn(
        "aui-md-pre overflow-x-auto rounded-t-none rounded-b-xl border border-t-0 border-border/50 bg-muted/30 p-3.5 text-code leading-relaxed",
        className,
      )}
      {...props}
    />
  );
}

const tagComponents: Components = {
  h1: ({ className, children, ...props }) => (
    <h1
      className={cn(
        "aui-md-h1 mt-5 mb-2 scroll-m-20 text-xl font-semibold first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    >
      {children}
    </h1>
  ),
  h2: ({ className, children, ...props }) => (
    <h2
      className={cn(
        "aui-md-h2 mt-5 mb-2 scroll-m-20 text-lg font-semibold first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    >
      {children}
    </h2>
  ),
  h3: ({ className, children, ...props }) => (
    <h3
      className={cn(
        "aui-md-h3 mt-4 mb-1.5 scroll-m-20 text-base font-semibold first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    >
      {children}
    </h3>
  ),
  h4: ({ className, children, ...props }) => (
    <h4
      className={cn(
        "aui-md-h4 mt-3.5 mb-1 scroll-m-20 text-base font-medium first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    >
      {children}
    </h4>
  ),
  h5: ({ className, children, ...props }) => (
    <h5
      className={cn("aui-md-h5 mt-3 mb-1 text-sm font-semibold first:mt-0 last:mb-0", className)}
      {...props}
    >
      {children}
    </h5>
  ),
  h6: ({ className, children, ...props }) => (
    <h6
      className={cn("aui-md-h6 mt-3 mb-1 text-sm font-medium first:mt-0 last:mb-0", className)}
      {...props}
    >
      {children}
    </h6>
  ),
  p: ({ className, ...props }) => (
    <p className={cn("aui-md-p my-3 leading-relaxed first:mt-0 last:mb-0", className)} {...props} />
  ),
  a: ({ className, children, ...props }) => (
    <a
      className={cn(
        "aui-md-a text-primary underline underline-offset-2 hover:text-primary/80",
        className,
      )}
      {...props}
    >
      {children}
    </a>
  ),
  blockquote: ({ className, ...props }) => (
    <blockquote
      className={cn(
        "aui-md-blockquote my-3 border-s-2 border-muted-foreground/30 ps-4 text-muted-foreground",
        className,
      )}
      {...props}
    />
  ),
  ul: ({ className, ...props }) => (
    <ul
      className={cn(
        "aui-md-ul my-3 ms-5 list-disc marker:text-muted-foreground [&>li]:mt-1",
        className,
      )}
      {...props}
    />
  ),
  ol: ({ className, ...props }) => (
    <ol
      className={cn(
        "aui-md-ol my-3 ms-5 list-decimal marker:text-muted-foreground [&>li]:mt-1",
        className,
      )}
      {...props}
    />
  ),
  hr: ({ className, ...props }) => (
    <hr className={cn("aui-md-hr my-3 border-muted-foreground/20", className)} {...props} />
  ),
  table: ({ className, ...props }) => (
    <div className="aui-md-table-wrapper my-3 overflow-x-auto">
      <table
        className={cn("aui-md-table w-full border-separate border-spacing-0", className)}
        {...props}
      />
    </div>
  ),
  th: ({ className, ...props }) => (
    <th
      className={cn(
        "aui-md-th bg-muted px-3 py-1.5 text-start font-medium first:rounded-ss-lg last:rounded-se-lg [[align=center]]:text-center [[align=right]]:text-right",
        className,
      )}
      {...props}
    />
  ),
  td: ({ className, ...props }) => (
    <td
      className={cn(
        "aui-md-td border-s border-b border-muted-foreground/20 px-3 py-1.5 text-start last:border-e [[align=center]]:text-center [[align=right]]:text-right",
        className,
      )}
      {...props}
    />
  ),
  tr: ({ className, ...props }) => (
    <tr
      className={cn(
        "aui-md-tr m-0 border-b p-0 first:border-t [&:last-child>td:first-child]:rounded-es-lg [&:last-child>td:last-child]:rounded-ee-lg",
        className,
      )}
      {...props}
    />
  ),
  li: ({ className, ...props }) => (
    <li className={cn("aui-md-li leading-relaxed", className)} {...props} />
  ),
  strong: ({ className, ...props }) => (
    <strong className={cn("aui-md-strong font-semibold", className)} {...props} />
  ),
  sup: ({ className, ...props }) => (
    <sup className={cn("aui-md-sup [&>a]:text-xs [&>a]:no-underline", className)} {...props} />
  ),
  code: function Code({ className, ...props }) {
    const isCodeBlock = useIsStreamdownCodeBlock();
    return (
      <code
        className={cn(
          !isCodeBlock &&
            "aui-md-inline-code rounded-md bg-muted px-1.5 py-0.5 font-mono text-code-inline",
          className,
        )}
        {...props}
      />
    );
  },
};

const baseComponents = { ...tagComponents, CodeHeader };

const defaultComponents = { ...baseComponents, pre: Pre, SyntaxHighlighter };

/**
 * The Markdown rendering an assistant answer uses, for anything rendering Markdown that is not a message
 * part — a stored `.md` original, for one. It carries the same plugins, the same sanitizing and the same
 * tag components, so a document and an answer read alike; the message-part slots stay behind, because
 * they belong to a thread.
 */
export const markdownRendering = {
  remarkPlugins: baseRemarkPlugins,
  rehypePlugins,
  plugins,
  components: tagComponents,
  preprocess,
};
