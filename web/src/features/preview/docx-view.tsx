import { Spinner } from "@/components/ui/spinner";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useAppTranslation } from "@/i18n/use-app-translation";
import { sanitizeDocxInPlace } from "@/features/preview/content/preview-kind";

/**
 * A Word document rendered by docx-preview, sanitized before it reaches the page. The pages stay on
 * `surface-document`, which is white in both themes, because a document is authored on white and a citation
 * highlight multiplies onto it. Pages keep their layout rather than reflowing; in a frame narrower than the widest
 * page, such as Chat's source panel, they are scaled down to its width, as a PDF opens fitted to its frame.
 */
export function DocxView({
  blob,
  onLoad,
}: {
  blob: Blob;
  onLoad: (result: { words: number; text: string }) => void;
}) {
  const body = useRef<HTMLDivElement>(null);
  const pages = useRef<HTMLDivElement>(null);
  const styles = useRef<HTMLDivElement>(null);
  // The widest page at full size, measured once it is rendered, and the width the frame leaves the pages.
  const [pageWidth, setPageWidth] = useState(0);
  const [frameWidth, setFrameWidth] = useState(0);
  const onLoadRef = useRef(onLoad);
  const [state, setState] = useState<"rendering" | "done" | "failed">("rendering");
  useEffect(() => {
    onLoadRef.current = onLoad;
  }, [onLoad]);
  useEffect(() => {
    const frame = body.current;
    if (!frame) return undefined;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setFrameWidth(Math.floor(entry.contentRect.width));
    });
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!pages.current || !styles.current) return undefined;
    let current = true;
    // A new document is measured at full size, before it is scaled.
    setPageWidth(0);
    const bodyElement = pages.current;
    const styleElement = styles.current;
    let adopted: CSSStyleSheet[] = [];
    void (async () => {
      try {
        const { renderAsync } = await import("docx-preview");
        // Render detached, then attach only sanitized markup and library <style> elements (Onyx sanitizeDocxHtml).
        const renderedBody = document.createElement("div");
        const renderedStyles = document.createElement("div");
        await renderAsync(blob, renderedBody, renderedStyles, {
          className: "docx",
          inWrapper: false,
          ignoreWidth: false,
          ignoreHeight: false,
          ignoreFonts: false,
          breakPages: true,
          useBase64URL: true,
          renderHeaders: true,
          renderFooters: true,
          renderFootnotes: true,
          renderEndnotes: true,
        });
        if (!current) return;
        sanitizeDocxInPlace(renderedBody);
        bodyElement.replaceChildren(...renderedBody.childNodes);
        // The deployment CSP (style-src 'self') refuses inline <style> elements; their rules are adopted as
        // constructed stylesheets, which the policy allows.
        adopted = Array.from(renderedStyles.querySelectorAll("style")).flatMap((style) => {
          try {
            const sheet = new CSSStyleSheet();
            sheet.replaceSync(style.textContent ?? "");
            return [sheet];
          } catch {
            return [];
          }
        });
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, ...adopted];
        styleElement.replaceChildren();
        setPageWidth(
          Math.max(
            0,
            ...Array.from(
              bodyElement.querySelectorAll<HTMLElement>("section.docx"),
              (page) => page.offsetWidth,
            ),
          ),
        );
        const text = bodyElement.innerText ?? "";
        onLoadRef.current({ words: text.split(/\s+/).filter(Boolean).length, text });
        setState("done");
      } catch {
        if (current) setState("failed");
      }
    })();
    return () => {
      current = false;
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
        (sheet) => !adopted.includes(sheet),
      );
    };
  }, [blob]);
  const ui = useAppTranslation();
  const scale =
    pageWidth > 0 && frameWidth > 0 && frameWidth < pageWidth ? frameWidth / pageWidth : 1;
  return (
    <>
      {state === "rendering" && (
        <div className="flex justify-center p-6" role="status">
          <span className="text-content-muted">
            <Spinner className="size-8" />
          </span>
        </div>
      )}
      {state === "failed" && (
        <p className="p-6 text-center text-sm text-content-secondary">
          {ui("Không đọc được tài liệu Word này.")}
        </p>
      )}
      <div ref={styles} />
      <div
        ref={body}
        data-slot="docx-preview"
        // Pages keep their layout as in Onyx, scaled down to a narrower frame instead of reflowing; the gutter
        // stays when a scaled document no longer needs its scrollbar, so the width it is scaled to holds.
        // The bottom padding leaves the floating toolbar its own room over the last page.
        className="scrollbar-gutter-stable overflow-auto px-4 pt-6 pb-20 text-content-document [&_section.docx]:mx-auto [&_section.docx]:mb-6 [&_section.docx]:bg-surface-document [&_section.docx]:shadow-md"
      >
        <div
          ref={pages}
          data-slot="docx-pages"
          className="zoom-scaled"
          style={scale < 1 ? ({ "--zoom-scale": scale } as CSSProperties) : undefined}
        />
      </div>
    </>
  );
}
