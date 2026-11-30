import { createFileRoute, redirect } from "@tanstack/react-router";
import { ASSISTANTS_SHOWN } from "@/lib/assistants-shown";

export const Route = createFileRoute("/_authenticated/_chat/assistants/$personaId/new")({
  /** A new topic with the assistant, written down by its first send; with the assistants hidden, a plain new chat. */
  beforeLoad: () => {
    if (!ASSISTANTS_SHOWN) throw redirect({ to: "/", replace: true });
  },
  component: () => null,
});
