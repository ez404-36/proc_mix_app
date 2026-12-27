import { create } from "zustand";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

import { generateAssistantResponse } from "../services/assistantService";
import { cancelAssistantGeneration } from "../services/assistantService";
import type {
  AssistantAction,
  AssistantChatMessage,
  AssistantGenerateResponse,
  AssistantHistoryMessage,
  AssistantObjectContext,
  AssistantRunSnapshot,
  AssistantTarget,
  AssistantContractFailure,
  AssistantSessionError,
} from "../types/assistant";
import { validateAssistantResponse } from "../utils/assistantContracts";
import { parseAssistantError } from "../utils/assistantErrors";
import { ASSISTANT_PATCH_RETRY_MARKER } from "../utils/assistantPatchFeedback";

interface AssistantSession {
  sessionKey: string;
  target: AssistantTarget;
  objectId: string | null;
  draftVersion: number;
  messages: AssistantChatMessage[];
  runSnapshot: AssistantRunSnapshot | null;
  attachedRunSnapshotId: string | undefined;
  isGenerating: boolean;
  streamingText: string | null;
  error: AssistantSessionError | null;
}

interface AssistantStoreState {
  session: AssistantSession | null;
  archivedMessages: Record<string, AssistantChatMessage[]>;
  startSession: (
    target: AssistantTarget,
    objectId: string | null,
    draftVersion: number,
    sessionKey?: string,
    initialMessages?: AssistantChatMessage[],
  ) => void;
  sendMessage: (
    context: AssistantObjectContext<unknown>,
    userMessage: string,
    options?: {
      attachedRunSnapshot?: AssistantRunSnapshot;
      replaceMessageId?: string;
    },
  ) => Promise<void>;
  retryLastMessage: (
    context: AssistantObjectContext<unknown>,
  ) => Promise<void>;
  cancelSession: () => Promise<void>;
  setRunSnapshot: (snapshot: AssistantRunSnapshot | null) => void;
  clearSession: () => void;
}

function messageId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `assistant-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

const MAX_HISTORY_MESSAGES = 30;
const MAX_HISTORY_CHARS = 64_000;

/**
 * Providers are stateless, so every request carries the recent transcript.
 * Patch retry replaces its final user message; earlier messages are preserved.
 */
function buildHistory(
  messages: AssistantChatMessage[],
  replaceMessageId?: string,
): AssistantHistoryMessage[] {
  const boundary = replaceMessageId === undefined
    ? messages.length
    : Math.max(
        0,
        messages.findIndex((message) => message.id === replaceMessageId),
      );
  const priorMessages = messages.slice(0, boundary);
  const history: AssistantHistoryMessage[] = priorMessages
    .slice(-MAX_HISTORY_MESSAGES)
    .map((message) => ({ role: message.role, text: message.text }));
  let totalChars = 0;
  const bounded: AssistantHistoryMessage[] = [];
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const message = history[index];
    if (message === undefined) continue;
    const nextTotal = totalChars + message.text.length;
    if (index < history.length - 1 && nextTotal > MAX_HISTORY_CHARS) break;
    totalChars = nextTotal;
    bounded.unshift(message);
  }
  return bounded;
}

function errorFromThrowable(error: unknown): AssistantSessionError {
  return parseAssistantError(error);
}

export const useAssistantStore = create<AssistantStoreState>()((set, get) => ({
  session: null,
  archivedMessages: {},
  startSession: (
    target,
    objectId,
    draftVersion,
    requestedSessionKey,
    initialMessages = [],
  ) => {
    const sessionKey =
      requestedSessionKey ?? `${target}:${objectId ?? "draft"}`;
    const current = get().session;
    if (current?.sessionKey === sessionKey) {
      if (current.draftVersion === draftVersion) return;
      set({
        session: {
          ...current,
          draftVersion,
          runSnapshot: null,
          attachedRunSnapshotId: undefined,
        },
      });
      return;
    }

    const archivedMessages: Record<string, AssistantChatMessage[]> = {
      ...get().archivedMessages,
    };
    if (current !== null) {
      archivedMessages[current.sessionKey] = current.messages;
    }
    set({
      archivedMessages,
      session: {
        sessionKey,
        target,
        objectId,
        draftVersion,
        messages: archivedMessages[sessionKey] ?? initialMessages,
        runSnapshot: null,
        attachedRunSnapshotId: undefined,
        isGenerating: false,
        streamingText: null,
        error: null,
      },
    });
  },
  /**
   * `replaceMessageId` is store-internal retry support: it resends a prompt
   * that already occupies the final chat slot without recreating its message.
   */
  sendMessage: async (context, userMessage, options) => {
    const current = get().session;
    if (!current || current.isGenerating || userMessage.trim() === "") return;
    const previouslyAttachedSnapshot =
      current.runSnapshot !== null &&
      current.attachedRunSnapshotId === current.runSnapshot.id
        ? current.runSnapshot
        : null;
    const attachedRunSnapshot =
      options?.attachedRunSnapshot ?? previouslyAttachedSnapshot;
    const user: AssistantChatMessage = {
      id: messageId(),
      role: "user",
      text: userMessage.trim(),
      createdAt: new Date().toISOString(),
      ...(userMessage.trim().startsWith(ASSISTANT_PATCH_RETRY_MARKER)
        ? { kind: "patchRetry" as const }
        : {}),
    };
    const replaceMessageId = options?.replaceMessageId;
    const history = buildHistory(current.messages, replaceMessageId);
    set({
      session: {
        ...current,
        messages:
          replaceMessageId === undefined
            ? [...current.messages, user]
            : current.messages,
        runSnapshot: null,
        attachedRunSnapshotId: undefined,
        isGenerating: true,
        streamingText: null,
        error: null,
      },
    });

    let unlisten: UnlistenFn | undefined;
    let streamed = "";
    try {
      unlisten = await listen<string>("assistant-stream-delta", (event) => {
        streamed += event.payload;
        set((state) => ({
          session: state.session
            ? { ...state.session, streamingText: streamed }
            : state.session,
        }));
      });
      const request = {
        target: current.target,
        objectId: current.objectId,
        draftVersion: current.draftVersion,
        userMessage: user.text,
        history,
        ...(attachedRunSnapshot !== null
          ? { attachedRunSnapshotId: attachedRunSnapshot.id }
          : {}),
      };
      const response: AssistantGenerateResponse =
        attachedRunSnapshot !== null
          ? await generateAssistantResponse(
              request,
              context,
              attachedRunSnapshot,
            )
          : await generateAssistantResponse(request, context);
      const validation = validateAssistantResponse(current.target, response);
      if (!validation.isValid) {
        throw {
          kind: "contract",
          issue: validation.issue ?? "action",
        } satisfies AssistantContractFailure;
      }
      const assistant: AssistantChatMessage = {
        id: response.messageId,
        role: "assistant",
        text: response.text,
        createdAt: new Date().toISOString(),
        action: response.action as AssistantAction | undefined,
      };
      set((state) => ({
        session: state.session
          ? {
              ...state.session,
              messages: [...state.session.messages, assistant],
              runSnapshot: null,
              attachedRunSnapshotId: undefined,
              isGenerating: false,
              streamingText: null,
              error: null,
            }
          : state.session,
      }));
    } catch (error: unknown) {
      set((state) => ({
        session: state.session
          ? {
              ...state.session,
              runSnapshot: null,
              attachedRunSnapshotId: undefined,
              isGenerating: false,
              streamingText: null,
              error: errorFromThrowable(error),
            }
          : state.session,
      }));
    } finally {
      unlisten?.();
    }
  },
  retryLastMessage: async (context) => {
    const current = get().session;
    if (!current || current.isGenerating || current.error === null) return;

    const lastMessage = current.messages[current.messages.length - 1];
    if (lastMessage?.role !== "user") return;

    await get().sendMessage(context, lastMessage.text, {
      replaceMessageId: lastMessage.id,
    });
  },
  cancelSession: async () => {
    const current = get().session;
    if (!current?.isGenerating) return;
    try {
      await cancelAssistantGeneration();
    } finally {
      set({
        session: {
          ...current,
          isGenerating: false,
          streamingText: null,
          error: null,
        },
      });
    }
  },
  setRunSnapshot: (snapshot) => {
    set((state) => ({
      session: state.session
        ? {
            ...state.session,
            runSnapshot: snapshot,
            attachedRunSnapshotId: snapshot?.id,
          }
        : state.session,
    }));
  },
  clearSession: () => {
    const current = get().session;
    if (current === null) return;
    set((state) => ({
      archivedMessages: {
        ...state.archivedMessages,
        [current.sessionKey]: [],
      },
      session: {
        ...current,
        messages: [],
        runSnapshot: null,
        attachedRunSnapshotId: undefined,
        isGenerating: current.isGenerating,
        streamingText: current.streamingText,
        error: null,
      },
    }));
  },
}));
