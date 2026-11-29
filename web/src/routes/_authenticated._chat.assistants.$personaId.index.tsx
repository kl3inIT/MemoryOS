import { createFileRoute, redirect } from "@tanstack/react-router";
import { listChatSessions } from "@/lib/hey-api/sdk.gen";
import { ASSISTANTS_SHOWN } from "@/lib/assistants-shown";

export const Route = createFileRoute("/_authenticated/_chat/assistants/$personaId/")({
  /**
   * Opening an assistant returns to its latest topic, or starts a new one when it has none; with the assistants
   * hidden, a plain new chat.
   */
  beforeLoad: async ({ params: { personaId } }) => {
    const { data } = await listChatSessions({
      query: { personaId, limit: 1, archived: false },
      signal: AbortSignal.timeout(30_000),
    });
    const latest = data[0];
    throw latest
      ? redirect({ to: "/chat/$sessionId", params: { sessionId: latest.id }, replace: true })
      : ASSISTANTS_SHOWN
        ? redirect({ to: "/assistants/$personaId/new", params: { personaId }, replace: true })
        : redirect({ to: "/", replace: true });
  },
});
