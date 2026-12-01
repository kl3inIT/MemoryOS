import { createFileRoute, redirect } from "@tanstack/react-router";
import { adminEntryTo } from "@/components/app-shell/admin-prefetch";
import { AdminAgentsPage } from "@/features/agents/admin-agents-page";
import { ASSISTANTS_SHOWN } from "@/lib/assistants-shown";

export const Route = createFileRoute("/_authenticated/admin/agents")({
  beforeLoad: ({ context: { queryClient } }) => {
    if (!ASSISTANTS_SHOWN) throw redirect({ to: adminEntryTo(queryClient), replace: true });
  },
  component: AdminAgentsPage,
});
