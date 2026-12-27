import type {
  AssistantBackendError,
  AssistantContractFailure,
  AssistantContractIssue,
  AssistantSessionError,
} from "../types/assistant";

const INVALID_RESPONSE_PREFIX = "ASSISTANT_INVALID_RESPONSE";
const INVALID_RESPONSE_SEPARATOR = " | raw: ";
const MAX_ERROR_REASON_CHARS = 800;

/**
 * Backend contract failures arrive as `ASSISTANT_INVALID_RESPONSE: <reason>
 * [| raw: <bounded model-output excerpt>]` where `<reason>` is either the
 * DEBUG variant name of `contract::AssistantContractError` (`Path`,
 * `Summary`, … — mapped to the panel's detailed "…: {{issue}}" message) or a
 * free-form parse-failure description (stage + serde error). The raw excerpt
 * is carried as `reason` and rendered in a collapsible details block so the
 * user can see WHAT the model returned instead of an opaque code.
 */
function invalidResponseFromBackend(rest: string): AssistantSessionError {
  const separatorStart = rest.indexOf(INVALID_RESPONSE_SEPARATOR);
  const head = (
    separatorStart === -1 ? rest : rest.slice(0, separatorStart)
  ).trim();
  const raw =
    separatorStart === -1
      ? ""
      : rest
          .slice(separatorStart + INVALID_RESPONSE_SEPARATOR.length)
          .trim();
  const bounded = (value: string): string =>
    value.slice(0, MAX_ERROR_REASON_CHARS);
  const issue = CONTRACT_ISSUE_DEBUG_NAMES[head];
  if (issue !== undefined) {
    return raw === ""
      ? { kind: "contract", issue }
      : { kind: "contract", issue, reason: bounded(raw) };
  }
  // Bare code with no reason — the legacy generic message.
  if (head === "") return "invalidAssistantResponse";
  return {
    kind: "invalidResponse",
    reason: bounded(raw === "" ? head : `${head} — raw: ${raw}`),
  };
}

/**
 * Backend contract failures use the DEBUG variant name of
 * `contract::AssistantContractError`. Mapping the variant keeps the panel's
 * detailed "…: {{issue}}" message instead of the generic invalid-response
 * text.
 */
const CONTRACT_ISSUE_DEBUG_NAMES: Record<string, AssistantContractIssue> = {
  Action: "action",
  MessageLength: "messageLength",
  Operation: "operation",
  OperationCount: "operationCount",
  Path: "path",
  ResponseLength: "responseLength",
  Summary: "summary",
  Warnings: "warnings",
};

const BACKEND_ERROR_CODES: Record<string, AssistantBackendError> = {
  ASSISTANT_DISABLED: "disabled",
  ASSISTANT_NOT_CONFIGURED: "notConfigured",
  ASSISTANT_NO_ACTIVE_PROVIDER: "noActiveProvider",
  ASSISTANT_NO_ACTIVE_MODEL: "noActiveModel",
  ASSISTANT_CODEX_NOT_CONFIGURED: "codexNotConfigured",
  ASSISTANT_API_KEY_MISSING: "apiKeyMissing",
  ASSISTANT_REMOTE_NOT_ALLOWED: "remoteNotAllowed",
  ASSISTANT_AUTH_FAILED: "authFailed",
  ASSISTANT_NETWORK: "network",
  ASSISTANT_TIMEOUT: "timeout",
  ASSISTANT_PROVIDER: "provider",
  ASSISTANT_INPUT_TOO_LARGE: "inputTooLarge",
  ASSISTANT_RUN_SNAPSHOTS_DISABLED: "runSnapshotsDisabled",
  ASSISTANT_RUN_SNAPSHOT_DENIED_FOR_OBJECT: "runSnapshotObjectDenied",
};

function contractFromObject(value: object): AssistantContractFailure | null {
  const record = value as { kind?: unknown; issue?: unknown };
  if (record.kind !== "contract" || typeof record.issue !== "string") {
    return null;
  }
  const failure: AssistantContractFailure = {
    kind: "contract",
    issue: record.issue as AssistantContractIssue,
  };
  if (typeof (value as { reason?: unknown }).reason === "string") {
    return { ...failure, reason: (value as { reason: string }).reason };
  }
  return failure;
}

/**
 * Classify an assistant-backend failure (a rejected IPC string, an Error from
 * the service boundary, or an already-typed session error) into the
 * `AssistantSessionError` the panels render. ONE implementation for the
 * workflow assistant panel and the run-assistant panel, so the generic
 * invalid-response text can never mask a diagnosable failure again.
 */
export function parseAssistantError(error: unknown): AssistantSessionError {
  const message =
    typeof error === "string"
      ? error
      : error instanceof Error
        ? error.message
        : null;
  if (message !== null) {
    const providerHttp = /^ASSISTANT_PROVIDER_HTTP_(\d{3})$/.exec(message);
    if (providerHttp !== null) {
      return {
        kind: "providerHttp",
        status: Number(providerHttp[1]),
      };
    }
    if (message.startsWith(INVALID_RESPONSE_PREFIX)) {
      return invalidResponseFromBackend(
        message.slice(INVALID_RESPONSE_PREFIX.length).replace(/^:\s*/, ""),
      );
    }
    const code = Object.keys(BACKEND_ERROR_CODES).find((prefix) =>
      message.startsWith(prefix),
    );
    if (code !== undefined) return BACKEND_ERROR_CODES[code];
    if (message === "Invalid assistant response returned by backend") {
      return "invalidAssistantResponse";
    }
  }
  if (typeof error === "object" && error !== null && "kind" in error) {
    const kind = (error as { kind: unknown }).kind;
    if (kind === "providerHttp" || kind === "backendCode") {
      return error as AssistantSessionError;
    }
    if (kind === "contract") {
      const failure = contractFromObject(error);
      if (failure !== null) return failure;
    }
  }
  return "invalidResponse";
}

/**
 * The bounded raw model-output excerpt attached to contract /
 * invalid-response failures (`reason`), or `null` when the error carries
 * none. Panels render it in a collapsible "Model output" details block.
 */
export function assistantErrorReason(
  error: AssistantSessionError,
): string | null {
  if (
    typeof error === "string" ||
    (error.kind !== "contract" && error.kind !== "invalidResponse")
  ) {
    return null;
  }
  return error.reason ?? null;
}
