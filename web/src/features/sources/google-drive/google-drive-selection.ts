import type {
  GetGoogleDriveConfigurationResponse,
  GoogleDriveSelectionPolicyResponse,
} from "@/lib/hey-api/types.gen";
import { appText, type AppCopy } from "@/i18n/app-text";
import type { PickedItem } from "./google-drive-picker-selection";

const MAX_GOOGLE_DRIVE_LINK_LENGTH = 2048;
/** Links a selection message quotes before counting the rest. */
const QUOTED_LINKS = 3;
const DRIVE_PATH =
  /^\/(?:drive\/(?:u\/[0-9]+\/)?folders|file\/(?:u\/[0-9]+\/)?d)\/([A-Za-z0-9_-]{1,256})(?:\/(?:view|edit|preview))?\/?$/;
const DOCUMENT_PATH =
  /^\/(?:document|spreadsheets|presentation)\/(?:u\/[0-9]+\/)?d\/([A-Za-z0-9_-]{1,256})(?:\/(?:edit|view|preview|copy|export|htmlview|present))?\/?$/;
const FILE_ID = /^[A-Za-z0-9_-]{1,256}$/;

export function parseGoogleDriveLinks(value: string) {
  return value
    .split(/[\r\n,]+/)
    .map((link) => link.trim())
    .filter(Boolean);
}

/**
 * The Drive file ID a pasted link names, read by the same rules as the server's
 * `DefaultGoogleDriveSourceService.fileId`; null when the server would refuse the link.
 */
export function googleDriveFileId(link: string): string | null {
  if (link.length > MAX_GOOGLE_DRIVE_LINK_LENGTH) return null;
  const raw = link.trim();
  // The server parses the link as written; a space or other character a URI cannot hold refuses it.
  if (/[\s"<>\\^`{|}]/.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  if (url.port !== "" && url.port !== "443") return null;
  const host = url.hostname.toLowerCase();
  const drive = host === "drive.google.com";
  if (!drive && host !== "docs.google.com") return null;
  let id: string | null = null;
  const match = (drive ? DRIVE_PATH : DOCUMENT_PATH).exec(url.pathname);
  if (match) id = match[1] ?? null;
  else if (drive && url.pathname === "/open" && url.search.length > 1) {
    for (const parameter of url.search.slice(1).split("&")) {
      const separator = parameter.indexOf("=");
      const name = separator < 0 ? parameter : parameter.slice(0, separator);
      if (decodeQueryPart(name) !== "id") continue;
      if (id !== null || separator < 0) return null;
      id = decodeQueryPart(parameter.slice(separator + 1));
    }
  } else return null;
  return id !== null && FILE_ID.test(id) && id !== "root" ? id : null;
}

function decodeQueryPart(value: string) {
  try {
    return decodeURIComponent(value.replace(/\+/g, " "));
  } catch {
    return null;
  }
}

/**
 * Adds to a failed selection verification's message the item the server reports as the one that
 * failed: a ticked item by its name, otherwise the pasted link naming it. A failure about neither
 * keeps its message alone.
 */
export function withFailedGoogleDriveLink(
  message: AppCopy,
  itemId: string | null,
  links: string[],
  picked: PickedItem[] = [],
): AppCopy {
  const name = itemId ? picked.find((item) => item.id === itemId)?.name : undefined;
  const link = itemId ? links.find((candidate) => googleDriveFileId(candidate) === itemId) : null;
  const named = name ?? (link ? shortLink(link) : null);
  if (!named) return message;
  return appText("{{message}} Link that failed: {{link}}", {
    message: typeof message === "string" ? appText(message) : message,
    link: named,
  });
}

function quoteLinks(links: string[]) {
  const quoted = links.slice(0, QUOTED_LINKS).map(shortLink).join(", ");
  return links.length > QUOTED_LINKS
    ? appText("{{links}} and {{count}} more", { links: quoted, count: links.length - QUOTED_LINKS })
    : quoted;
}

function shortLink(link: string) {
  return link.length > 80 ? `${link.slice(0, 77)}…` : link;
}

/** Links the server would refuse as malformed, then links naming a file an earlier link names. */
function linkIssue(links: string[]) {
  const malformed = links.filter((link) => googleDriveFileId(link) === null);
  if (malformed.length)
    return appText(
      "These links are not Google Drive file or folder links: {{links}}. Paste HTTPS links to a specific file or folder.",
      { links: quoteLinks(malformed) },
    );
  const seen = new Set<string>();
  const duplicates = links.filter((link) => {
    const id = googleDriveFileId(link) as string;
    if (seen.has(id)) return true;
    seen.add(id);
    return false;
  });
  if (duplicates.length)
    return appText(
      "These links name a file or folder already listed: {{links}}. Remove the repeated links.",
      { links: quoteLinks(duplicates) },
    );
  return null;
}

export function googleDriveSelectionError(
  body: { scopeMode: "GENERAL" | "SPECIFIC"; links: string[]; linkedDocumentIds?: string[] },
  policy: GoogleDriveSelectionPolicyResponse | undefined,
) {
  if (!policy) return "Selection policy is unavailable. Refresh it before submitting.";
  if (body.scopeMode === "SPECIFIC" && body.links.length === 0)
    return "Supply at least one file or folder link.";
  if (body.links.length > policy.maxExplicitRootsPerSource)
    return appText(
      "Use at most {{count}} explicit file or folder roots. Folder descendants do not consume this quota.",
      { count: policy.maxExplicitRootsPerSource },
    );
  if (body.links.some((link) => link.length > MAX_GOOGLE_DRIVE_LINK_LENGTH))
    return "Each link must be no longer than 2,048 characters.";
  const issue = linkIssue(body.links);
  if (issue) return issue;
  if ((body.linkedDocumentIds?.length ?? 0) > policy.maxLinkedDocuments)
    return appText("Approve at most {{count}} linked documents.", {
      count: policy.maxLinkedDocuments,
    });
  if (new TextEncoder().encode(JSON.stringify(body)).byteLength > policy.maxRequestBytes)
    return appText(
      "The selection request exceeds the server's {{count}}-byte limit. Reduce the submitted links.",
      { count: policy.maxRequestBytes },
    );
  return null;
}

export function reconcileGoogleDriveConfiguration(
  current: GetGoogleDriveConfigurationResponse | undefined,
  incoming: GetGoogleDriveConfigurationResponse,
) {
  if (!current) return incoming;
  const scope =
    current.revision > incoming.revision || current.credentialRevision > incoming.credentialRevision
      ? current
      : incoming;
  const sameAuthority =
    current.revision === incoming.revision &&
    current.credentialId === incoming.credentialId &&
    current.credentialRevision === incoming.credentialRevision;
  const discovery =
    sameAuthority && current.discoveryRevision > incoming.discoveryRevision ? current : scope;
  const schedule = current.scheduleRevision > incoming.scheduleRevision ? current : incoming;
  return {
    ...scope,
    discoveryRevision: discovery.discoveryRevision,
    discoveredAt: discovery.discoveredAt,
    discoveryErrors: discovery.discoveryErrors,
    counts: discovery.counts,
    syncIntervalMinutes: schedule.syncIntervalMinutes,
    syncPaused: schedule.syncPaused,
    scheduleRevision: schedule.scheduleRevision,
  };
}
