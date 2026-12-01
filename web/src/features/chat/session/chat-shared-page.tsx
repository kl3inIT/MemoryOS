import { useAppTranslation } from "@/i18n/use-app-translation";
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
  type ThreadMessageLike,
} from "@assistant-ui/react";
import { queryOptions, useQuery } from "@tanstack/react-query";
import type { z } from "zod";
import { AppShellHeader } from "@/components/app-shell/app-shell-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  getSharedChatHistoryQueryKey,
  getSharedChatSessionOptions,
} from "@/lib/hey-api/@tanstack/react-query.gen";
import { getSharedChatHistory } from "@/lib/hey-api/sdk.gen";
import type { ChatMessage, SharedSession } from "@/lib/hey-api/types.gen";
import { ChatThread } from "@/features/chat/thread/chat-thread";
import { sourcesSchema } from "@/features/chat/sources/chat-evidence";
import { artifactsSchema } from "@/features/chat/thread/chat-artifacts";

/** A shared conversation as the API sends it; the published contract marks its fields optional. */
function sharedSessionOf({ id, title = "", rootMessageId }: SharedSession) {
  if (id === undefined || rootMessageId === undefined)
    throw new TypeError("A shared conversation carries its id and root message.");
  return { id, title, rootMessageId };
}
type SharedMessage = Omit<ChatMessage, "sources" | "artifacts"> & {
  sources: z.infer<typeof sourcesSchema>;
  artifacts: z.infer<typeof artifactsSchema>;
};

async function loadShared(sessionId: string, signal: AbortSignal) {
  signal = AbortSignal.any([signal, AbortSignal.timeout(30000)]);
  const messages: SharedMessage[] = [];
  let characters = 0;
  for (let page = 0; page < 100; page++) {
    const { data } = await getSharedChatHistory({
      path: { sessionId },
      query: { after: messages.at(-1)?.id, limit: 100 },
      signal,
    });
    if (data.length === 0) return messages;
    characters += data.reduce(
      (count, message) =>
        count +
        message.content.length +
        (message.artifacts ?? []).reduce(
          (size, artifact) => size + (artifact.spec?.length ?? 0),
          0,
        ),
      0,
    );
    if (characters > 8000000 || data.at(-1)?.id === messages.at(-1)?.id)
      throw new Error("Shared history exceeds the browser limit");
    messages.push(
      ...data.map((message) => ({
        ...message,
        sources: sourcesSchema.parse(message.sources),
        artifacts: artifactsSchema.parse(message.artifacts),
      })),
    );
  }
  throw new Error("Shared history exceeds the browser limit");
}

/** The whole shared branch, read page by page under the generated history key. */
function sharedHistoryOptions(sessionId: string) {
  return queryOptions({
    queryKey: [...getSharedChatHistoryQueryKey({ path: { sessionId } }), "all"] as const,
    queryFn: ({ signal }) => loadShared(sessionId, signal),
  });
}

export function ChatSharedPage({ sessionId }: { sessionId: string }) {
  const ui = useAppTranslation();

  const access = useQuery({
    ...getSharedChatSessionOptions({ path: { sessionId } }),
    select: sharedSessionOf,
    retry: false,
    gcTime: 0,
    refetchInterval: 30000,
  });
  const shared = useQuery({
    ...sharedHistoryOptions(sessionId),
    retry: false,
    gcTime: 0,
    enabled: access.isSuccess,
  });
  const reload = () => {
    void access.refetch();
    void shared.refetch();
  };
  return (
    <>
      <AppShellHeader title={ui("Hội thoại được chia sẻ")} />
      <div className="flex h-full min-h-0 flex-col">
        {access.isError || shared.isError ? (
          <div className="flex flex-col gap-3 p-6">
            <Alert variant="destructive">
              <AlertDescription>
                {ui(
                  "Hội thoại không khả dụng. Liên kết có thể đã bị thu hồi hoặc bạn không thuộc tổ chức được chia sẻ.",
                )}
              </AlertDescription>
            </Alert>
            <div>
              <Button prominence="secondary" onClick={reload}>
                {ui("Tải lại")}
              </Button>
            </div>
          </div>
        ) : access.isPending || shared.isPending ? (
          <p role="status" className="p-6">
            {ui("Đang tải hội thoại…")}
          </p>
        ) : (
          <>
            <div className="border-b border-border-subtle px-6 py-3">
              <h1 className="font-medium">{access.data.title}</h1>
              <p className="mt-1 text-xs text-content-muted">
                {ui("Chỉ đọc · Nhánh hiện đang được chủ hội thoại chia sẻ")}
              </p>
              <Button
                size="sm"
                prominence="internal"
                pending={shared.isFetching || access.isFetching}
                onClick={reload}
              >
                {ui("Tải lại hội thoại")}
              </Button>
            </div>
            <SharedTranscript sessionId={sessionId} messages={shared.data} />
          </>
        )}
      </div>
    </>
  );
}

function convertMessage(message: SharedMessage): ThreadMessageLike {
  return {
    id: message.id,
    role: message.role === "USER" ? "user" : "assistant",
    content: [{ type: "text", text: message.content }],
    metadata: {
      custom: {
        serverStatus: message.status,
        sources: message.sources,
        artifacts: message.artifacts,
      },
    },
  };
}
function SharedTranscript({
  sessionId,
  messages,
}: {
  sessionId: string;
  messages: SharedMessage[];
}) {
  const ui = useAppTranslation();

  const runtime = useExternalStoreRuntime({
    messages,
    convertMessage,
    isDisabled: true,
    onNew: async () => {
      throw new Error("Shared conversations are read-only");
    },
  });
  if (messages.length === 0)
    return (
      <p className="p-6 text-content-secondary">{ui("Chưa có tin nhắn đã lưu để hiển thị.")}</p>
    );
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ChatThread
        citationSession={{ sessionId, shared: true }}
        readOnly
        modelPicker={null}
        connection="ready"
        stopping={false}
        checking={false}
        onStop={() => {}}
        onCheck={async () => {}}
      />
    </AssistantRuntimeProvider>
  );
}
