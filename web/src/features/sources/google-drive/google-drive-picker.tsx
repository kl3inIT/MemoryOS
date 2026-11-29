import { useInfiniteQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, HardDrive, X } from "lucide-react";
import { useEffect, useId, useState, type Ref } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { IconButton } from "@/components/ui/icon-button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { StatusBadge } from "@/components/ui/status-badge";
import { uiLocale } from "@/i18n/format";
import { useAppTranslation } from "@/i18n/use-app-translation";
import { ApiError } from "@/lib/api";
import { browseGoogleDriveCredentialInfiniteOptions } from "@/lib/hey-api/@tanstack/react-query.gen";
import type {
  GoogleDriveBrowseItemResponse,
  GoogleDriveBrowseResponse,
  GoogleDriveSelectionPolicyResponse,
} from "@/lib/hey-api/types.gen";
import { cn } from "@/lib/utils";
import { FileTypeIcon } from "@/features/sources/shared/file-type-icon";
import { sourceMutationError } from "@/features/sources/shared/source-errors";
import { GoogleDriveLinks } from "./google-drive-links";
import { selectedIds, tick, untick, type PickedItem } from "./google-drive-picker-selection";
import { parseGoogleDriveLinks } from "./google-drive-selection";

/** A level is read again after this long, so a reopened folder costs no Drive call while choosing. */
const levelFreshness = 5 * 60_000;

type Selection = { picked: PickedItem[]; pastedText: string };
type PickerProps = {
  credentialId: string;
  policy: GoogleDriveSelectionPolicyResponse | undefined;
  picked: PickedItem[];
  pastedText: string;
  disabled: boolean;
  /** The selection's problem, shown under the picker; empty when another surface reports it. */
  errorMessage?: string | null;
  inputRef?: Ref<HTMLTextAreaElement>;
  onChange: (next: Selection) => void;
  /**
   * The credential could not be used to browse (it needs reconnecting, was revoked or changed), so
   * the owner reloads its state; the picker never retries such a failure on its own.
   */
  onCredentialProblem?: () => void;
  /** Escape in the pasted links; returns whether it was taken. */
  onEscape?: () => boolean;
};
type TreeContext = {
  credentialId: string;
  ids: ReadonlySet<string>;
  disabled: boolean;
  onToggle: (item: GoogleDriveBrowseItemResponse, checked: boolean) => void;
  onCredentialProblem?: () => void;
};

function levelQuery(credentialId: string, parentId?: string) {
  return {
    ...browseGoogleDriveCredentialInfiniteOptions({
      path: { credentialId },
      query: parentId ? { parentId } : {},
    }),
    initialPageParam: { path: { credentialId }, query: {} },
    getNextPageParam: (last: GoogleDriveBrowseResponse) => last.nextCursor ?? undefined,
    retry: false,
    staleTime: levelFreshness,
  };
}

/** The IDs of an item's descendants in the levels already read; levels never opened are unknown. */
function loadedDescendantIds(client: QueryClient, credentialId: string, id: string) {
  const found: string[] = [];
  const pending = [id];
  const seen = new Set(pending);
  while (pending.length) {
    const parent = pending.pop() as string;
    const level = client.getQueryData(levelQuery(credentialId, parent).queryKey);
    for (const child of level?.pages.flatMap((page) => page.items) ?? []) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      found.push(child.id);
      if (child.expandable) pending.push(child.id);
    }
  }
  return found;
}

/**
 * Browses the credential's My Drive and Shared drives and ticks folders and files. Ticks and pasted
 * links are one selection: a loaded item a pasted link names shows as ticked.
 */
export function GoogleDrivePicker({
  credentialId,
  policy,
  picked,
  pastedText,
  disabled,
  errorMessage,
  inputRef,
  onChange,
  onCredentialProblem,
  onEscape,
}: PickerProps) {
  const ui = useAppTranslation();
  const client = useQueryClient();
  const headingId = useId();
  const pastedLinks = parseGoogleDriveLinks(pastedText);
  const ids = selectedIds(picked, pastedLinks);
  const count = picked.length + pastedLinks.length;

  const onToggle = (item: GoogleDriveBrowseItemResponse, checked: boolean) => {
    if (!checked) {
      onChange(untick(picked, pastedText, item.id));
      return;
    }
    const descendants = loadedDescendantIds(client, credentialId, item.id);
    // A ticked folder covers its descendants, so pasted links to loaded ones are dropped as well.
    let next: Selection = { picked, pastedText };
    for (const id of descendants)
      if (ids.has(id) && !picked.some((candidate) => candidate.id === id))
        next = untick(next.picked, next.pastedText, id);
    const kind = item.kind === "FOLDER" ? "FOLDER" : "FILE";
    const choice = { id: item.id, name: item.name, kind, mimeType: item.mimeType } as const;
    onChange({ picked: tick(next.picked, choice, descendants), pastedText: next.pastedText });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 md:grid-cols-5">
        <section
          aria-label={ui("Choose from Drive")}
          className="min-w-0 rounded-md border border-border-subtle md:col-span-3"
        >
          <ScrollArea className="h-80">
            <div className="p-1">
              <Level
                context={{ credentialId, ids, disabled, onToggle, onCredentialProblem }}
                covered={false}
              />
            </div>
          </ScrollArea>
        </section>
        <section className="flex min-w-0 flex-col gap-2 rounded-md border border-border-subtle p-3 md:col-span-2">
          {/* A label, not a heading: the picker sits inside sections that own the heading. */}
          <p id={headingId} className="text-sm font-medium text-content-primary">
            {ui("Selected ({{count}})", { count: count.toLocaleString(uiLocale()) })}
          </p>
          {picked.length ? (
            <ul aria-labelledby={headingId} className="flex flex-col gap-1 text-sm">
              {picked.map((item) => (
                <li key={item.id} className="flex min-w-0 items-center gap-2">
                  <FileTypeIcon name={item.name} mimeType={item.mimeType} />
                  <span className="min-w-0 flex-1 truncate text-content-primary">{item.name}</span>
                  <IconButton
                    size="sm"
                    aria-label={ui("Remove {{name}}", { name: item.name })}
                    disabled={disabled}
                    onClick={() => onChange(untick(picked, pastedText, item.id))}
                  >
                    <X aria-hidden="true" />
                  </IconButton>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-content-muted">
              {pastedLinks.length
                ? ui("Only pasted links are selected.")
                : ui("Tick folders or files in Drive.")}
            </p>
          )}
        </section>
      </div>
      {errorMessage ? (
        <p role="alert" className="text-sm text-status-danger-content">
          {errorMessage}
        </p>
      ) : null}
      <Collapsible defaultOpen={pastedText.trim() !== ""}>
        <CollapsibleTrigger asChild>
          <Button prominence="tertiary" className="group w-fit">
            <ChevronRight
              aria-hidden="true"
              className="transition-transform group-data-[state=open]:rotate-90 motion-reduce:transition-none"
            />
            {ui("Paste links instead")}
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="mt-2">
          <GoogleDriveLinks
            scopeMode="SPECIFIC"
            policy={policy}
            value={pastedText}
            inputRef={inputRef}
            disabled={disabled}
            // The picker reports the combined selection's problem once, above.
            errorMessage=""
            onChange={(value) => onChange({ picked, pastedText: value })}
            onEscape={onEscape}
          />
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}

function Level({
  context,
  parent,
  covered,
}: {
  context: TreeContext;
  parent?: GoogleDriveBrowseItemResponse;
  /** Whether this level sits inside a ticked folder. */
  covered: boolean;
}) {
  const ui = useAppTranslation();
  const client = useQueryClient();
  const level = useInfiniteQuery(levelQuery(context.credentialId, parent?.id));
  const { credentialId, onCredentialProblem } = context;
  // A conflict means the credential changed under the picker: levels read under it are stale, so
  // they are read again on the next mount, and the owner reloads the credential's state.
  useEffect(() => {
    if (!(level.error instanceof ApiError) || level.error.status !== 409) return;
    void client.invalidateQueries({
      queryKey: [{ _id: "browseGoogleDriveCredential", path: { credentialId } }],
      refetchType: "none",
    });
    onCredentialProblem?.();
  }, [client, credentialId, level.error, onCredentialProblem]);
  const items = level.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {level.isPending ? (
        <p role="status" className="px-2 py-2 text-sm text-content-muted">
          {parent ? ui("Loading folder contents…") : ui("Loading Drive…")}
        </p>
      ) : null}
      {level.isError ? (
        <div className="flex flex-col items-start gap-2 px-2 py-2">
          <p role="alert" className="text-sm text-status-danger-content">
            {ui(sourceMutationError(level.error, "google-drive"))}
          </p>
          <Button
            prominence="secondary"
            disabled={level.isFetching}
            onClick={() => void level.refetch()}
          >
            {ui("Retry")}
          </Button>
        </div>
      ) : null}
      {items.length ? (
        <ul
          aria-label={parent ? ui("Contents of {{name}}", { name: parent.name }) : ui("Drives")}
          className="flex min-w-0 flex-col gap-px text-sm"
        >
          {items.map((item) => (
            <Node key={item.id} context={context} item={item} covered={covered} />
          ))}
        </ul>
      ) : null}
      {level.isSuccess && !items.length && !level.hasNextPage ? (
        <p className="px-2 py-2 text-sm text-content-muted">{ui("This folder is empty.")}</p>
      ) : null}
      {level.hasNextPage ? (
        <Button
          prominence="tertiary"
          className="h-auto w-full justify-start py-2"
          disabled={level.isFetchingNextPage}
          aria-label={
            parent ? ui("Load more items in {{v1}}", { v1: parent.name }) : ui("Load more drives")
          }
          onClick={() => void level.fetchNextPage()}
        >
          <ChevronDown aria-hidden="true" />
          {level.isFetchingNextPage ? ui("Loading…") : ui("Load more")}
        </Button>
      ) : null}
    </div>
  );
}

function Node({
  context,
  item,
  covered,
}: {
  context: TreeContext;
  item: GoogleDriveBrowseItemResponse;
  covered: boolean;
}) {
  const ui = useAppTranslation();
  const branchId = useId();
  const [expanded, setExpanded] = useState(false);
  const ticked = covered || context.ids.has(item.id);
  const drive = item.kind === "MY_DRIVE" || item.kind === "SHARED_DRIVE";
  return (
    <li className="min-w-0">
      <div className="flex min-w-0 items-center gap-2 rounded-md pr-1 hover:bg-surface-subtle">
        {item.expandable ? (
          <Button
            prominence="tertiary"
            className="size-8 shrink-0 p-0"
            aria-label={ui("{{v1}} {{v2}}", {
              v1: ui(expanded ? "Collapse" : "Expand"),
              v2: item.name,
            })}
            aria-expanded={expanded}
            aria-controls={expanded ? branchId : undefined}
            onClick={() => setExpanded(!expanded)}
          >
            <ChevronRight
              aria-hidden="true"
              className={cn(
                "transition-transform motion-reduce:transition-none",
                expanded && "rotate-90",
              )}
            />
          </Button>
        ) : (
          <span aria-hidden="true" className="w-8 shrink-0" />
        )}
        {item.selectable ? (
          <Checkbox
            aria-label={ui("Choose {{name}}", { name: item.name })}
            checked={ticked}
            disabled={context.disabled || covered}
            onCheckedChange={(checked) => context.onToggle(item, checked === true)}
          />
        ) : (
          <span aria-hidden="true" className="w-4 shrink-0" />
        )}
        {drive ? (
          <HardDrive aria-hidden="true" className="size-4 shrink-0 text-content-muted" />
        ) : (
          <FileTypeIcon name={item.name} mimeType={item.mimeType} />
        )}
        <span className="min-w-0 flex-1 py-1 break-words text-content-primary">{item.name}</span>
        {item.kind === "FILE" && !item.supported ? (
          <StatusBadge tone="warning">{ui("Unsupported")}</StatusBadge>
        ) : null}
      </div>
      {expanded ? (
        <div id={branchId} className="ml-4 min-w-0 border-l border-border-subtle pb-1 pl-2">
          <Level context={context} parent={item} covered={ticked} />
        </div>
      ) : null}
    </li>
  );
}
