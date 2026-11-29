import { createFileRoute, redirect } from "@tanstack/react-router";
import { ASSISTANTS_SHOWN } from "@/lib/assistants-shown";

/** An assistant is created from a short dialog on the agents page; this address opens it there. */
export const Route = createFileRoute("/_authenticated/agents_/create")({
  beforeLoad: () => {
    throw ASSISTANTS_SHOWN
      ? redirect({ to: "/agents", search: { create: true }, replace: true })
      : redirect({ to: "/", replace: true });
  },
});
