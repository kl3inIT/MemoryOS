import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import { adminEntryTo } from "@/components/app-shell/admin-prefetch";
import { ASSISTANTS_SHOWN } from "@/lib/assistants-shown";

/** No page lives below the agents administration; while that is hidden, an address below it leads where it does. */
export const Route = createFileRoute("/_authenticated/admin/agents_/$")({
  beforeLoad: ({ context: { queryClient } }) => {
    throw ASSISTANTS_SHOWN
      ? notFound()
      : redirect({ to: adminEntryTo(queryClient), replace: true });
  },
});
