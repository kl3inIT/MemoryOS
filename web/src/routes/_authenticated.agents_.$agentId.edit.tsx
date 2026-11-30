import { createFileRoute, redirect, stripSearchParams } from "@tanstack/react-router";
import { AgentEditorPage } from "@/features/agents/agent-editor";
import { ASSISTANTS_SHOWN } from "@/lib/assistants-shown";
import {
  agentEditorSearchSchema,
  DEFAULT_AGENT_EDITOR_SEARCH,
} from "@/features/agents/agent-editor-search";

export const Route = createFileRoute("/_authenticated/agents_/$agentId/edit")({
  validateSearch: agentEditorSearchSchema,
  search: { middlewares: [stripSearchParams(DEFAULT_AGENT_EDITOR_SEARCH)] },
  beforeLoad: () => {
    if (!ASSISTANTS_SHOWN) throw redirect({ to: "/", replace: true });
  },
  component: function EditAgentRoute() {
    const { agentId } = Route.useParams();
    const { tab } = Route.useSearch();
    const navigate = Route.useNavigate();
    return (
      <AgentEditorPage
        key={agentId}
        agentId={agentId}
        tab={tab}
        onTabChange={(next) =>
          void navigate({ search: { tab: next }, replace: true, resetScroll: false })
        }
      />
    );
  },
});
