import { createFileRoute, redirect } from "@tanstack/react-router";
import { z } from "zod";
import { AgentsPage } from "@/features/agents/agents-page";
import { ASSISTANTS_SHOWN } from "@/lib/assistants-shown";

export const Route = createFileRoute("/_authenticated/agents")({
  /** `agent` opens that agent's detail view, the target of a copied share link; `create` opens the create dialog. */
  validateSearch: z.object({
    agent: z.string().optional().catch(undefined),
    create: z.boolean().optional().catch(undefined),
  }),
  beforeLoad: () => {
    if (!ASSISTANTS_SHOWN) throw redirect({ to: "/", replace: true });
  },
  component: AgentsPage,
});
