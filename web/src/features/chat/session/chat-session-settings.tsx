import { useAppTranslation } from "@/i18n/use-app-translation";
import { useEffect, useRef, useState } from "react";
import { useMatch, useNavigate, useParams, useRouterState } from "@tanstack/react-router";
import { useAui } from "@assistant-ui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useIsMobile } from "@/hooks/use-mobile";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { NativeSelect } from "@/components/ui/native-select";
import {
  configureChatSessionMutation,
  listAvailableChatModelsQueryKey,
} from "@/lib/hey-api/@tanstack/react-query.gen";
import type { ChatSession } from "@/lib/hey-api/types.gen";
import { FormDialog } from "@/components/composites/form-dialog";
import { ASSISTANTS_SHOWN } from "@/lib/assistants-shown";
import { personasOptions } from "@/features/chat/chat-personas-api";
import { projectsOptions } from "@/features/chat/projects/chat-projects-api";
import { ChatBranchOrigin } from "@/features/chat/thread/chat-branch-action";
import { ChatSessionFiles } from "./chat-session-files";
import { ChatSessionMenu } from "./chat-session-menu";
import { SharingDialog } from "./chat-sharing-dialog";
import { waitForChatFile } from "@/features/library/files";
import { composerAttachment } from "@/features/chat/composer/use-composer-file-selection";
import { useRefreshChatSessions } from "@/features/chat/runtime/chat-threads-context";

export function ChatSessionSettings({
  session,
  busy,
  onChange,
  deleteSession,
  onDelete,
  onShowMessage,
}: {
  session?: ChatSession;
  busy: boolean;
  onChange: () => Promise<void>;
  deleteSession?: () => Promise<void>;
  onDelete: () => void;
  onShowMessage?: (messageId: string) => Promise<boolean>;
}) {
  const [configuring, setConfiguring] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);
  const filesOpener = useRef<HTMLElement | null>(null);
  // A phone keeps the conversation's title readable: Files and Share wait in the conversation menu.
  const compact = useIsMobile();
  if (!session) return null;
  return (
    <div className="flex shrink-0 items-center gap-1">
      <ChatBranchOrigin session={session} />
      <ChatSessionFiles
        sessionId={session.id}
        onShowMessage={onShowMessage}
        open={filesOpen}
        onOpenChange={setFilesOpen}
        trigger={!compact}
        restoreFocusRef={filesOpener}
      />
      {!compact && <SharingDialog sessionId={session.id} />}
      <ChatSessionMenu
        session={session}
        onShowFiles={
          compact
            ? (menuButton) => {
                filesOpener.current = menuButton;
                setFilesOpen(true);
              }
            : undefined
        }
        busy={busy}
        onChange={onChange}
        deleteSession={deleteSession}
        onDelete={onDelete}
        onConfigure={() => setConfiguring(true)}
      />
      {configuring && (
        <ChatSessionConfigureDialog
          session={session}
          busy={busy}
          onChange={onChange}
          onClose={() => setConfiguring(false)}
        />
      )}
    </div>
  );
}

/**
 * Moves a conversation to another agent or Project; the change applies from the next turn. With the assistants hidden
 * only the Project can change, and the conversation keeps its assistant.
 */
function ChatSessionConfigureDialog({
  session,
  busy,
  onChange,
  onClose,
}: {
  session: ChatSession;
  busy: boolean;
  onChange: () => Promise<void>;
  onClose: () => void;
}) {
  const ui = useAppTranslation();
  const cache = useQueryClient();
  const refreshSessions = useRefreshChatSessions();
  const [personaId, setPersona] = useState(session.personaId);
  const [projectId, setProject] = useState(session.projectId ?? "");
  const personas = useQuery(personasOptions());
  const projects = useQuery(projectsOptions());
  const configure = useMutation(configureChatSessionMutation());
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={ui("Cấu hình hội thoại")}
      description={ui("Thay đổi áp dụng cho lượt tiếp theo. Lịch sử đã lưu giữ nguyên.")}
      submitDisabled={
        busy || personas.isFetching || projects.isFetching || personas.isError || projects.isError
      }
      onSubmit={async () => {
        await configure.mutateAsync({
          path: { sessionId: session.id },
          body: { personaId, projectId: projectId || null },
          signal: AbortSignal.timeout(30000),
        });
        await onChange();
        // The agent decides which models the conversation may use.
        await cache.invalidateQueries({ queryKey: listAvailableChatModelsQueryKey() });
        await refreshSessions(session.id);
      }}
    >
      <FieldGroup>
        {ASSISTANTS_SHOWN && (
          <Field>
            <FieldLabel htmlFor="chat-session-agent">{ui("Trợ lý")}</FieldLabel>
            <NativeSelect
              id="chat-session-agent"
              value={personaId}
              onChange={(e) => setPersona(e.target.value)}
            >
              {personas.data?.map((persona) => (
                <option key={persona.id} value={persona.id}>
                  {persona.name}
                </option>
              ))}
              {personas.isPending && <option value={personaId}>{ui("Đang tải trợ lý…")}</option>}
              {personas.data && !personas.data.some((p) => p.id === personaId) && (
                <option value={personaId}>{ui("Trợ lý không còn khả dụng")}</option>
              )}
            </NativeSelect>
          </Field>
        )}
        <Field>
          <FieldLabel htmlFor="chat-session-project">{ui("Dự án")}</FieldLabel>
          <NativeSelect
            id="chat-session-project"
            value={projectId}
            onChange={(e) => setProject(e.target.value)}
          >
            <option value="">{ui("Ngoài dự án")}</option>
            {projects.data?.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
            {projectId && projects.isPending && (
              <option value={projectId}>{ui("Đang tải dự án…")}</option>
            )}
            {projectId && projects.data && !projects.data.some((p) => p.id === projectId) && (
              <option value={projectId}>{ui("Dự án không còn khả dụng")}</option>
            )}
          </NativeSelect>
        </Field>
      </FieldGroup>
      {(personas.isError || projects.isError) && (
        <Alert variant="destructive">
          <AlertDescription>{ui("Không tải đủ cấu hình.")}</AlertDescription>
          <AlertAction>
            <Button
              type="button"
              size="sm"
              prominence="internal"
              onClick={() => {
                void personas.refetch();
                void projects.refetch();
              }}
            >
              {ui("Tải lại")}
            </Button>
          </AlertAction>
        </Alert>
      )}
    </FormDialog>
  );
}

const seededSessions = new Set<string>();

export function ChatStarterPrompts({
  personaId,
  disabled,
}: {
  personaId?: string;
  disabled: boolean;
}) {
  const aui = useAui();
  const personas = useQuery(personasOptions());
  const persona = personaId
    ? personas.data?.find((p) => p.id === personaId)
    : personas.data?.find((p) => p.builtin);
  const navigate = useNavigate();
  const { sessionId } = useParams({ strict: false });
  // A conversation carries the question and the list of files the file preview may send.
  const { ask, attach } =
    useMatch({ from: "/_authenticated/_chat/chat/$sessionId", shouldThrow: false })?.search ?? {};
  /**
   * What a new conversation was opened with: a question from an agent's detail view, and the library files a
   * question in the file preview was about. Every file is attached before the question is sent, so the answer
   * is given about them; dropping both search values keeps a reload from asking twice.
   */
  useEffect(() => {
    const attachments = attach ?? [];
    if (
      (!ask && attachments.length === 0) ||
      !sessionId ||
      disabled ||
      seededSessions.has(sessionId)
    )
      return;
    seededSessions.add(sessionId);
    const composer = aui.thread.composer();
    void (async () => {
      let attached = true;
      for (const id of attachments)
        try {
          const file = await waitForChatFile(id, AbortSignal.timeout(120_000));
          await composer.addAttachment(composerAttachment(file));
        } catch {
          attached = false;
        }
      if (!ask) return;
      composer.setText(ask);
      // send() appends the question to the thread at once; from here the thread's own error and retry handle
      // it. A file that never arrived leaves the question in the composer instead, so it is not asked about
      // nothing.
      if (attached) composer.send();
    })().finally(() => navigate({ to: "/chat/$sessionId", params: { sessionId }, replace: true }));
  }, [ask, attach, sessionId, disabled, aui, navigate]);
  // A first question for a new topic with an assistant is sent once; its send writes the topic down and opens it.
  const newTopic = useMatch({
    from: "/_authenticated/_chat/assistants/$personaId/new",
    shouldThrow: false,
  });
  const firstQuestion = useRouterState({
    select: (state) => (newTopic ? state.location.state.ask : undefined),
  });
  const newTopicPersona = newTopic?.params?.personaId;
  useEffect(() => {
    const key = `${newTopicPersona}:${firstQuestion}`;
    if (!firstQuestion || !newTopicPersona || !persona || disabled || seededSessions.has(key))
      return;
    seededSessions.add(key);
    // Drop the question from history state first, so a reload or Back never sends it again.
    void navigate({
      to: "/assistants/$personaId/new",
      params: { personaId: newTopicPersona },
      state: (previous) => ({ ...previous, ask: undefined }),
      replace: true,
    });
    const composer = aui.thread.composer();
    composer.setText(firstQuestion);
    composer.send();
  }, [firstQuestion, newTopicPersona, persona, disabled, aui, navigate]);
  return <StarterPromptButtons prompts={persona?.starterPrompts ?? []} disabled={disabled} />;
}

/** An assistant's conversation starters; choosing one puts it in the composer. */
export function StarterPromptButtons({
  prompts,
  disabled,
}: {
  prompts: string[];
  disabled: boolean;
}) {
  const aui = useAui();
  return (
    <div className="mt-5 flex flex-wrap justify-center gap-2 empty:hidden">
      {prompts.map((text, index) => (
        <Button
          key={index}
          prominence="secondary"
          disabled={disabled}
          className="h-auto max-w-full text-left whitespace-normal"
          onClick={() => aui.thread.composer().setText(text)}
        >
          {text}
        </Button>
      ))}
    </div>
  );
}
