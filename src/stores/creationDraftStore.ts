import { create } from "zustand";

/**
 * Entity types that own a full-screen creation form. A creation draft is not
 * the same thing as an editing session: it exists while the future entity is
 * still unsaved and has no stable entity id of its own.
 */
export type CreationDraftKind =
  | "command"
  | "workflow"
  | "schedule"
  | "miniapp";

/**
 * JSON-compatible opaque snapshot. Each editor owns serialization and
 * validation of its own shape; the store deliberately does not know form
 * fields so command, schedule, workflow and mini-app payloads can evolve
 * independently.
 */
export type CreationDraftPayload = Record<string, unknown>;

export interface CreationDraft {
  /** Stable id used by the editor target and the resume picker. */
  id: string;
  kind: CreationDraftKind;
  /** Last user-visible creation timestamp (ISO-8601). */
  savedAt: string;
  /** Whole form snapshot. `structuredClone`d before it leaves the store. */
  payload: CreationDraftPayload;
}

interface CreationDraftState {
  drafts: Record<string, CreationDraft>;
  createDraft: (
    kind: CreationDraftKind,
    payload?: CreationDraftPayload,
  ) => string;
  saveDraft: (
    kind: CreationDraftKind,
    id: string,
    payload: CreationDraftPayload,
  ) => void;
  removeDraft: (id: string) => void;
  removeKind: (kind: CreationDraftKind) => void;
}

const STORAGE_KEY = "procmix.creation-drafts.v1";
const KINDS: ReadonlyArray<CreationDraftKind> = [
  "command",
  "workflow",
  "schedule",
  "miniapp",
];

function isCreationDraftKind(value: unknown): value is CreationDraftKind {
  return typeof value === "string" && KINDS.includes(value as CreationDraftKind);
}

function isPayload(value: unknown): value is CreationDraftPayload {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readDraft(value: unknown): CreationDraft | null {
  if (
    !isPayload(value) ||
    typeof value.id !== "string" ||
    value.id.trim() === "" ||
    !isCreationDraftKind(value.kind) ||
    typeof value.savedAt !== "string" ||
    Number.isNaN(new Date(value.savedAt).getTime()) ||
    !isPayload(value.payload)
  ) {
    return null;
  }
  return {
    id: value.id,
    kind: value.kind,
    savedAt: value.savedAt,
    payload: value.payload,
  };
}

function readStorage(): Record<string, CreationDraft> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return {};
    const drafts: Record<string, CreationDraft> = {};
    for (const item of parsed) {
      const draft = readDraft(item);
      if (draft !== null) drafts[draft.id] = draft;
    }
    return drafts;
  } catch {
    // A malformed local snapshot must never make the app fail to start.
    // Dropping it is safer than keeping a value the editors cannot decode.
    return {};
  }
}

function writeStorage(drafts: Record<string, CreationDraft>): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.values(drafts)));
  } catch {
    // Private webview modes and quota failures are non-fatal: the in-memory
    // store still works for the current session.
  }
}

function makeDraftId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `draft-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function clonePayload(payload: CreationDraftPayload): CreationDraftPayload {
  // All supported editors store plain JSON data. Reading the value back
  // through JSON is cheaper than a generic deep clone and also guarantees
  // that no runtime-only object reaches the persisted snapshot.
  return JSON.parse(JSON.stringify(payload)) as CreationDraftPayload;
}

function persist(state: CreationDraftState): Record<string, CreationDraft> {
  writeStorage(state.drafts);
  return state.drafts;
}

/**
 * Synchronous local storage-backed store. Local storage is intentionally used
 * instead of the application database: the write is available to the webview
 * immediately after each render commit, which is exactly what a crash-safe
 * draft needs. Secrets are stripped by callers before they enter a payload.
 */
export const useCreationDraftStore = create<CreationDraftState>()((set, get) => ({
  drafts: readStorage(),

  createDraft: (kind, payload = {}) => {
    const id = makeDraftId();
    const draft: CreationDraft = {
      id,
      kind,
      savedAt: new Date().toISOString(),
      payload: clonePayload(payload),
    };
    set((state) => ({ drafts: { ...state.drafts, [id]: draft } }));
    persist(get());
    return id;
  },

  saveDraft: (kind, id, payload) => {
    const current = get().drafts[id];
    // The target can outlive its draft (for example after it was explicitly
    // discarded in another surface). Recreating such a record would silently
    // resurrect a draft the user asked to delete.
    if (current === undefined || current.kind !== kind) return;
    const draft: CreationDraft = {
      ...current,
      savedAt: new Date().toISOString(),
      payload: clonePayload(payload),
    };
    set((state) => ({ drafts: { ...state.drafts, [id]: draft } }));
    persist(get());
  },

  removeDraft: (id) => {
    set((state) => {
      if (state.drafts[id] === undefined) return state;
      const drafts = { ...state.drafts };
      delete drafts[id];
      return { drafts };
    });
    persist(get());
  },

  removeKind: (kind) => {
    set((state) => {
      const drafts = Object.fromEntries(
        Object.values(state.drafts)
          .filter((draft) => draft.kind !== kind)
          .map((draft) => [draft.id, draft]),
      );
      return { drafts };
    });
    persist(get());
  },
}));

export function listCreationDrafts(
  drafts: Record<string, CreationDraft>,
  kind: CreationDraftKind,
): CreationDraft[] {
  return Object.values(drafts)
    .filter((draft) => draft.kind === kind)
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}
