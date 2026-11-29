import { createFileRoute, redirect } from "@tanstack/react-router";
import { ASSISTANTS_SHOWN } from "@/lib/assistants-shown";

/** The assistants page became the agent gallery; old links keep working. */
export const Route = createFileRoute("/_authenticated/assistants/")({
  beforeLoad: () => {
    throw redirect({ to: ASSISTANTS_SHOWN ? "/agents" : "/", replace: true });
  },
});
