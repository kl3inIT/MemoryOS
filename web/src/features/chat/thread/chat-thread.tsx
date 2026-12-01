import { useAppTranslation } from "@/i18n/use-app-translation";
import { AuiIf, ThreadPrimitive, useAuiState } from "@assistant-ui/react";
import type { ReactNode } from "react";
import { ChatSourcesWorkspace } from "@/features/chat/sources/chat-sources";
import { CitationSessionContext } from "@/features/chat/sources/chat-citation-evidence";

const NO_SESSION = {};
import { cn } from "@/lib/utils";
import { useChatPreferences } from "@/features/identity/chat-preferences";
import type { ConnectionState } from "@/features/chat/runtime/chat-transport";
import { ChatAttachmentStaging } from "@/features/chat/composer/chat-attachment-staging";
import { ChatPasteTiles } from "@/features/chat/composer/chat-paste-tiles";
import { ChatSelectionToolbar } from "./chat-quote";
import { ChatThreadComposer } from "./chat-thread-composer";
import { AssistantMessage, UserMessage } from "./chat-thread-messages";

export function ChatThread({
  composerMenu,
  modelPicker,
  modelNotice,
  connection,
  stopping,
  onStop,
  error,
  onCheck,
  checking,
  starters,
  greeting,
  welcome,
  afterComposer,
  readOnly = false,
  sendDisabled = false,
  placeholder,
  followUpsFor,
  citationSession,
}: {
  /** Left of the composer toolbar: the `+` menu for files and tools. */
  composerMenu?: ReactNode;
  /** Right of the composer toolbar, beside Send. */
  modelPicker: ReactNode;
  modelNotice?: string;
  connection: ConnectionState;
  stopping: boolean;
  onStop: () => void;
  error?: string;
  onCheck: () => Promise<void>;
  checking: boolean;
  starters?: ReactNode;
  /** The assistant's greeting, in place of the default heading. */
  greeting?: string;
  welcome?: ReactNode;
  afterComposer?: ReactNode;
  readOnly?: boolean;
  /** Blocks Send while the conversation's agent and its tool policy are still unknown. */
  sendDisabled?: boolean;
  /** The composer's hint in place of "Nhập câu hỏi…". */
  placeholder?: string;
  /** The answer whose follow-up questions are being written (MEM-266). */
  followUpsFor?: string;
  /** The conversation its answers' citation checks are read from, and whether through a share (#1006). */
  citationSession?: { sessionId?: string; shared?: boolean };
}) {
  const ui = useAppTranslation();

  const isEmpty = useAuiState((state) => state.thread.isEmpty);
  // Onyx "Chat Auto-scroll": follow the answer while it is written unless the member turned it off.
  const autoScroll = useChatPreferences().data?.autoScroll ?? true;
  return (
    <ChatAttachmentStaging>
      <CitationSessionContext value={citationSession ?? NO_SESSION}>
        <ChatSourcesWorkspace>
          <ThreadPrimitive.Root className="aui-root @container/thread flex h-full min-h-0 min-w-0 flex-1 flex-col [&_[data-chat-search-match]]:rounded-xl [&_[data-chat-search-match]]:bg-highlight-match/40">
            <ThreadPrimitive.Viewport
              data-testid="chat-viewport"
              autoScroll={autoScroll}
              className={cn(
                "relative flex min-h-0 flex-1 scrollbar-gutter-stable flex-col overflow-x-hidden overflow-y-auto px-4 pt-6 @xl/thread:px-8",
                isEmpty && !welcome && "justify-center",
              )}
            >
              <AuiIf condition={(state) => state.thread.isEmpty}>
                <div className="mx-auto mb-8 w-full max-w-3xl text-center">
                  {welcome ?? (
                    <h1 className="text-2xl font-medium tracking-tight text-balance @xl/thread:text-3xl">
                      {greeting || ui("Bạn muốn tìm hiểu điều gì?")}
                    </h1>
                  )}
                  {!welcome && starters}
                </div>
              </AuiIf>
              <div className="mx-auto flex w-full max-w-3xl flex-col gap-7 pb-8 font-main-content-body empty:hidden">
                <ThreadPrimitive.Messages>
                  {({ message }) =>
                    message.role === "user" ? (
                      <UserMessage readOnly={readOnly} />
                    ) : (
                      <AssistantMessage readOnly={readOnly} followUpsFor={followUpsFor} />
                    )
                  }
                </ThreadPrimitive.Messages>
              </div>
              {!readOnly && (
                <ChatPasteTiles>
                  <ChatThreadComposer
                    composerMenu={composerMenu}
                    modelPicker={modelPicker}
                    modelNotice={modelNotice}
                    connection={connection}
                    stopping={stopping}
                    onStop={onStop}
                    error={error}
                    onCheck={onCheck}
                    checking={checking}
                    sendDisabled={sendDisabled}
                    isEmpty={isEmpty}
                    placeholder={placeholder}
                  />
                </ChatPasteTiles>
              )}
              {isEmpty && afterComposer && (
                <div className="mx-auto w-full max-w-3xl pb-8">{afterComposer}</div>
              )}
            </ThreadPrimitive.Viewport>
            {!readOnly && <ChatSelectionToolbar />}
          </ThreadPrimitive.Root>
        </ChatSourcesWorkspace>
      </CitationSessionContext>
    </ChatAttachmentStaging>
  );
}
