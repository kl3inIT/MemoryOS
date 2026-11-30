import { useMutation } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useActionNotifications } from "@/components/ui/action-notifications";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { appText } from "@/i18n/app-text";
import { useAppTranslation } from "@/i18n/use-app-translation";
import { reindexSourceMutation } from "@/lib/hey-api/@tanstack/react-query.gen";
import type { SourceReindexResponse } from "@/lib/hey-api/types.gen";
import { sourceMutationError } from "@/features/sources/shared/source-errors";

function reindexNotice({ queued, alreadyQueued, skipped }: SourceReindexResponse) {
  if (skipped && alreadyQueued)
    return appText(
      "{{queued}} files queued for reindexing. {{skipped}} skipped. {{alreadyQueued}} already in progress.",
      { queued, skipped, alreadyQueued },
    );
  if (skipped)
    return appText("{{queued}} files queued for reindexing. {{skipped}} skipped.", {
      queued,
      skipped,
    });
  if (alreadyQueued)
    return appText(
      "{{queued}} files queued for reindexing. {{alreadyQueued}} already in progress.",
      {
        queued,
        alreadyQueued,
      },
    );
  return appText("{{queued}} files queued for reindexing.", { queued });
}

/**
 * Reindexes every current file of a Source from its stored content, after confirmation. The work
 * shows in the Source's status and Files, which the caller refreshes once the request is accepted.
 */
export function SourceReindexAllAction({
  sourceId,
  sourceName,
  disabled,
  onRequested,
}: {
  sourceId: string;
  sourceName: string;
  disabled: boolean;
  onRequested: () => void;
}) {
  const ui = useAppTranslation();
  const notify = useActionNotifications();
  const reindex = useMutation(reindexSourceMutation());
  return (
    <ConfirmDialog
      trigger={
        <Button prominence="tertiary" disabled={disabled}>
          <RefreshCw data-icon="inline-start" aria-hidden="true" />
          {ui("Reindex all")}
        </Button>
      }
      title={ui("Reindex all files?")}
      description={ui(
        "Every file in {{source}} is indexed again from its stored content. Search keeps using the current index until each file is ready.",
        { source: sourceName },
      )}
      confirmLabel={ui("Reindex all")}
      pendingLabel={ui("Requesting reindex")}
      confirmTone="default"
      onConfirm={async () => {
        const result = await reindex.mutateAsync({ path: { sourceId } });
        notify({ tone: "info", title: "Reindex requested", description: reindexNotice(result) });
        onRequested();
      }}
      errorMessage={(cause) => sourceMutationError(cause, "reindex")}
    />
  );
}
