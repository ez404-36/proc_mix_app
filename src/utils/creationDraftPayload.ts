import type { AssistantChatMessage } from "../types/assistant";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function stringOrDefault(
  payload: Record<string, unknown> | undefined,
  key: string,
  fallback: string,
): string {
  const value = payload?.[key];
  return typeof value === "string" ? value : fallback;
}

export function booleanOrDefault(
  payload: Record<string, unknown> | undefined,
  key: string,
  fallback: boolean,
): boolean {
  const value = payload?.[key];
  return typeof value === "boolean" ? value : fallback;
}

export function stringArrayOrDefault(
  payload: Record<string, unknown> | undefined,
  key: string,
): string[] {
  const value = payload?.[key];
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

export function objectOrDefault<T extends object>(
  payload: Record<string, unknown> | undefined,
  key: string,
  fallback: T,
  isValue: (value: unknown) => value is T,
): T {
  const value = payload?.[key];
  return isValue(value) ? value : fallback;
}

export function toCreationPayload(
  value: object,
): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

export function firstStringField(
  payload: Record<string, unknown>,
  keys: ReadonlyArray<string>,
): string | undefined {
  for (const key of keys) {
    const value = payload[key];
    if (typeof value === "string" && value.trim() !== "") {
      return value;
    }
  }
  return undefined;
}

export function isAssistantChatMessage(
  value: unknown,
): value is AssistantChatMessage {
  if (!isRecord(value)) return false;
  const actionValid =
    value.action === undefined ||
    (isRecord(value.action) && typeof value.action.kind === "string");
  return (
    typeof value.id === "string" &&
    (value.role === "user" || value.role === "assistant") &&
    typeof value.text === "string" &&
    typeof value.createdAt === "string" &&
    (value.kind === undefined || value.kind === "patchRetry") &&
    actionValid
  );
}
