import { z } from "zod";
import type { Root, RootContent } from "mdast";
import { documentSourceTypesSchema } from "@/features/documents/document-source-presentation";

// Presentation-only metadata recorded when the evidence was cited; older answers omit both.
const mediaTypeSchema = z.string().min(1).max(160).nullish();
// The SHA-256 of a cited passage's body, which the server compares when the citation is read; older answers omit it.
const fingerprintSchema = z
  .string()
  .regex(/^[0-9a-f]{64}$/)
  .nullish();
const sourceTypesSchema = documentSourceTypesSchema.optional();
// Zod runs a refinement even after its own URL check failed, so a malformed URL must fail, not throw.
function parsedUrl(url: string): URL | undefined {
  try {
    return new URL(url);
  } catch {
    return undefined;
  }
}

// The provider's adapter builds the link from what that provider returned; only an https address is opened.
const providerUrlSchema = z
  .string()
  .max(2048)
  .url()
  .refine((url) => {
    const parsed = parsedUrl(url);
    return parsed?.protocol === "https:" && !parsed.username && !parsed.password;
  })
  .nullish();

const documentSourceSchema = z
  .object({
    citationId: z.number().int().min(1),
    documentId: z.string().uuid(),
    generation: z.string().uuid(),
    fileId: z.null().optional(),
    fileLocation: z.null().optional(),
    web: z.null().optional(),
    title: z.string().max(1024),
    startOrdinal: z.number().int().min(0).max(9999),
    endOrdinal: z.number().int().min(0).max(9999),
    // The passage search matched inside the range; answers saved before it was recorded omit it.
    matchingOrdinal: z.number().int().min(0).max(9999).nullish(),
    provenance: z
      .array(
        z.object({
          ordinal: z.number().int().nonnegative(),
          provenanceJson: z.string().max(8192),
          fingerprint: fingerprintSchema,
        }),
      )
      .min(1)
      .max(60),
    mediaType: mediaTypeSchema,
    sourceTypes: sourceTypesSchema,
    providerUrl: providerUrlSchema,
  })
  .refine(
    (source) =>
      source.endOrdinal >= source.startOrdinal &&
      (source.matchingOrdinal == null ||
        (source.matchingOrdinal >= source.startOrdinal &&
          source.matchingOrdinal <= source.endOrdinal)) &&
      source.provenance.every(
        (item) => item.ordinal >= source.startOrdinal && item.ordinal <= source.endOrdinal,
      ),
    "Source provenance must stay within its ordered passage range",
  );
export const sourceSchema = z.union([
  z.object({
    citationId: z.number().int().min(1),
    title: z.string().max(1024),
    documentId: z.null(),
    generation: z.null(),
    fileId: z.null(),
    fileLocation: z.null().optional(),
    startOrdinal: z.literal(0),
    endOrdinal: z.literal(0),
    matchingOrdinal: z.null().optional(),
    provenance: z.array(z.never()).max(0),
    web: z.object({
      url: z
        .string()
        .max(2048)
        .url()
        .refine((url) => {
          const parsed = parsedUrl(url);
          return (
            !!parsed &&
            ["http:", "https:"].includes(parsed.protocol) &&
            !parsed.username &&
            !parsed.password
          );
        }),
      excerpt: z.string().max(4000),
      retrievedAt: z.string().datetime({ offset: true }),
    }),
    mediaType: z.null().optional(),
    sourceTypes: z.array(z.never()).max(0).optional(),
    providerUrl: z.null().optional(),
  }),
  documentSourceSchema,
  z.object({
    citationId: z.number().int().min(1),
    fileId: z.string().uuid(),
    web: z.null().optional(),
    fileLocation: z
      .union([
        z.object({
          offset: z.number().int().min(0).max(2000000),
          count: z.number().int().min(1).max(16000),
          generation: z.null(),
          ordinal: z.null(),
          fingerprint: z.null().optional(),
        }),
        z.object({
          offset: z.null(),
          count: z.null(),
          generation: z.string().uuid(),
          ordinal: z.number().int().min(0).max(9999),
          fingerprint: fingerprintSchema,
        }),
      ])
      .nullish(),
    title: z.string().max(1024),
    documentId: z.null(),
    generation: z.null(),
    startOrdinal: z.literal(0),
    endOrdinal: z.literal(0),
    matchingOrdinal: z.null().optional(),
    provenance: z.array(z.never()).max(0),
    mediaType: mediaTypeSchema,
    sourceTypes: z.array(z.never()).max(0).optional(),
    providerUrl: z.null().optional(),
  }),
]);
export type ChatSource = z.infer<typeof sourceSchema>;
// No citation count cap, as Onyx; the server bounds stored bytes.
export const sourcesSchema = z.array(sourceSchema);
/**
 * Transform prose only; code and existing links keep their original meaning. Each mark is numbered by its place among
 * the answer's marks (`data-occurrence`) and carries the numbers of all of them in order (`data-marks`), which the
 * server's citation check numbers by the same rule (#1006): a mark's evidence is used only when the two agree.
 */
export function remarkCitations() {
  return (tree: Root) => {
    const marks: { id: number; data: { hProperties: Record<string, string> } }[] = [];
    function walk(parent: { children: RootContent[] }) {
      parent.children = parent.children.flatMap((node): RootContent[] => {
        if (node.type === "text") {
          const parts: RootContent[] = [];
          let offset = 0;
          for (const match of node.value.matchAll(/\[(\d{1,5})\]/g)) {
            const id = Number(match[1]);
            if (id < 1) continue;
            if (match.index > offset)
              parts.push({ type: "text", value: node.value.slice(offset, match.index) });
            const data = {
              hProperties: { dataOccurrence: String(marks.length) } as Record<string, string>,
            };
            marks.push({ id, data });
            parts.push({
              type: "link",
              url: `#citation-${id}`,
              data,
              children: [{ type: "text", value: match[0] }],
            });
            offset = match.index + match[0].length;
          }
          parts.push({ type: "text", value: node.value.slice(offset) });
          return parts;
        }
        if ("children" in node && node.type !== "link" && node.type !== "linkReference")
          walk(node as { children: RootContent[] });
        return [node];
      });
    }
    walk(tree);
    const numbers = marks.map((mark) => mark.id).join(",");
    for (const mark of marks) mark.data.hProperties.dataMarks = numbers;
  };
}

/**
 * Models trained on ChatGPT prefix the links to files they generated with `sandbox:`, which the link hardener shows as
 * "[blocked]". The prefix is dropped: the file_link run_python returned then opens its preview, and any other path
 * stays plain text as every model-written path does.
 */
export function remarkSandboxLinks() {
  return (tree: Root) => {
    function walk(node: Root | RootContent) {
      if (node.type === "link" && /^sandbox:\//.test(node.url))
        node.url = node.url.slice("sandbox:".length);
      if ("children" in node) for (const child of node.children) walk(child);
    }
    walk(tree);
  };
}
