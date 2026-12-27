// Full-screen mini-app constructor (`miniapp-editor` view): a low-code visual
// canvas builder. Three panes — palette (left) | canvas (center) | properties
// (right) — mirror the workflow editor's split, but hand-rolled (no reactflow:
// mini-apps are compact control panels, not node graphs).
//
// Palette→canvas creation uses native HTML5 DnD (custom `application/procmix-
// widget` MIME), the same pattern as the workflow palette. On-canvas widget
// repositioning uses a pointer-capture drag snapped to an 8px grid, the same
// pattern as the Terminal split handle. The target to edit comes from
// `useUIStore.miniappEditorTarget` (create vs. edit, with the mini-app id to
// edit and an optional by-category category pre-fill); leaving is an explicit
// navigation back to the Mini-Apps list. A local draft (`MiniApp`) isolates
// edits until Save.
//
// The properties inspector reuses the per-kind sub-forms below (ActionEditor,
// StatusSourceEditor, StatusConfigFields, MappingEditor, …) unchanged.

import { Message } from "@arco-design/web-react";
import type {
    DragEvent as ReactDragEvent,
    ReactElement,
    PointerEvent as ReactPointerEvent
} from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCommandStore } from "../../stores/commandStore";
import { useMiniAppStore } from "../../stores/miniappStore";
import { useUIStore } from "../../stores/uiStore";
import { useCreationDraftStore } from "../../stores/creationDraftStore";
import { useWorkflowStore } from "../../stores/workflowStore";
import type {
    MiniApp,
    MiniAppWidget,
    PanelSize,
    WidgetLayout
} from "../../types";
import type { AssistantChatMessage } from "../../types/assistant";
import type { AssistantPatch } from "../../types/assistant";
import {
    buildMiniAppAssistantContext,
    createAssistantDraftVersion,
} from "../../utils/assistantContext";
import {
    applyAssistantPatchToMiniApp,
    type AssistantPatchApplyError,
} from "../../utils/assistantPatches";
import { collectCategoriesFrom, collectTagsFrom } from "../../utils/commandFilters";
import { getCommandName } from "../../utils/commandLabels";
import type { MiniAppValidationIssue } from "../../utils/validateMiniApp";
import {
    hasWidgetIssue,
    validateMiniApp
} from "../../utils/validateMiniApp";
import { AssistantPanel } from "../Assistant";
import { ConfirmDialog } from "../ConfirmDialog";
import { useCreationDraftAutosave } from "../../hooks/useCreationDraftAutosave";
import { useFinishCreationDraftTransition } from "../../hooks/useCreationDraftTransition";
import {
    isAssistantChatMessage,
    isRecord,
    toCreationPayload,
} from "../../utils/creationDraftPayload";
import type { DropdownOption } from "../Dropdown";
import { HoverTooltip } from "../HoverTooltip";
import {
    ArrowLeftIcon,
    CancelIcon,
    RedoIcon,
    SaveIcon,
    UndoIcon
} from "../icons";
import { GRID_SIZE, MIN_PANEL_HEIGHT, MIN_PANEL_WIDTH, MIN_WIDGET_W, PaletteCoversAllKinds, ResizeHandle, WIDGET_KINDS, blankDraft, clamp, clampLayoutToPanel, clampWidgetsToPanel, fingerprintDraft, isPristineWidget, makeWidget, makeWidgetAt, makeWidgetId, minWidgetHeightFor, resolveTabPanelSize, resolveWidgetTabLayout, snap } from "./MiniAppEditor/constants";
import { previewLabel, widgetKindGlyph } from "./MiniAppEditor/forms";
import { PropertiesPanel } from "./MiniAppEditor/properties";
import { MiniAppMetaModal } from "./MiniAppMetaModal";
import { MiniAppWidget as MiniAppWidgetView } from "./MiniAppWidget";
/** MIME type carried by a palette drag payload (HTML5 DnD, like the workflow
 *  palette's `application/procmix-node`). */
const DRAG_MIME = "application/procmix-widget";
// Compile-time palette exhaustiveness: the palette array above is NOT
// type-checked against the widget union (any `kind[]` accepts a subset), and
// a kind missing from it silently disappears from the author UI — exactly the
// regression that shipped with the W5 widgets. This assertion turns a
// missing palette entry into a build error in THIS file.
const _paletteCoversAllKinds: PaletteCoversAllKinds = true;
void _paletteCoversAllKinds;
/** Bounded undo history depth. Deep enough for a full editing session, small
 *  enough that 50 structural clones of a draft never matter. */
const UNDO_LIMIT = 50;
// --- geometry helpers ------------------------------------------------------
// --- inline-env (de)serialisation ------------------------------------------
// --- widget factory --------------------------------------------------------
// --- artifact references ---------------------------------------------------
// --- dirty tracking --------------------------------------------------------
// --- geometry clamping -----------------------------------------------------

/**
 * Grab/release pointer capture, tolerating a stale pointer id.
 *
 * `setPointerCapture` throws `NotFoundError` when the pointer is already gone
 * (a pointer that ended between the event dispatching and this handler
 * running — and, in jsdom, always, because the API is unimplemented). The
 * drag itself is still correct without capture: the move/up listeners are
 * bound to the same element and the pointer is already over it. Swallowing
 * here is therefore handling the condition, not hiding it — losing capture
 * only means the drag ends if the pointer leaves the element.
 */
function capturePointer(target: Element, pointerId: number): void {
  try {
    target.setPointerCapture(pointerId);
  } catch {
    // No capture — the drag still works, it just cannot follow the pointer
    // outside the element.
  }
}

function releasePointer(target: Element, pointerId: number): void {
  try {
    target.releasePointerCapture(pointerId);
  } catch {
    // Capture was never granted (see `capturePointer`), or already released.
  }
}

// --- palette DnD payload ---------------------------------------------------

interface WidgetDropPayload {
  kind: MiniAppWidget["kind"];
}

/** Parse + validate the HTML5 DnD payload. Foreign / malformed drags are
 *  ignored (returns null) so a stray drop never creates a broken widget. */
function parseWidgetPayload(raw: string): WidgetDropPayload | null {
  if (raw === "") return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === "object" && parsed !== null && "kind" in parsed) {
      const kind = (parsed as { kind: unknown }).kind;
      if (
        typeof kind === "string" &&
        (WIDGET_KINDS as readonly string[]).includes(kind)
      ) {
        return { kind: kind as MiniAppWidget["kind"] };
      }
    }
  } catch {
    // Malformed payload (e.g. a foreign drag) — ignore.
  }
  return null;
}

/** Drag-start for a palette entry: stash the widget kind in the dataTransfer.
 *  The entry is a real `<button>` (keyboard-reachable); `<button draggable>`
 *  participates in HTML5 DnD exactly like the workflow palette's does. */
function paletteDragStart(
  event: ReactDragEvent<HTMLButtonElement>,
  kind: MiniAppWidget["kind"],
): void {
  event.dataTransfer.setData(DRAG_MIME, JSON.stringify({ kind }));
  event.dataTransfer.effectAllowed = "copy";
}

/** Deep-clone a widget under a fresh id, offset one grid step down-right and
 *  re-clamped into the panel. Used by Duplicate (properties panel / Ctrl+D). */
function duplicateWidget(
  widget: MiniAppWidget,
  panel: PanelSize,
): MiniAppWidget {
  const clone = structuredClone(widget);
  return {
    ...clone,
    id: makeWidgetId(),
    layout: clampLayoutToPanel(
      {
        ...clone.layout,
        x: clone.layout.x + GRID_SIZE,
        y: clone.layout.y + GRID_SIZE,
      },
      panel,
      minWidgetHeightFor(clone.kind),
    ),
  };
}

/** True when a keyboard event originates inside a text-editing control, so an
 *  editor-level shortcut (undo, Delete, arrow-nudge) must NOT hijack it.
 *  Mirrors `WorkflowCanvas`'s guard. */
function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return target.isContentEditable;
}

/**
 * Build the draft the editor opens with: a clone of the mini-app being
 * edited, or a blank draft carrying the by-category create flow's category
 * pre-fill. Extracted so `draft` and its baseline fingerprint are seeded
 * from the SAME object — a pre-filled category must not read as an unsaved
 * change.
 */
function makeOpeningDraft(
  existing: MiniApp | null,
  initialCategoryId: string | undefined,
  draftPayload?: Record<string, unknown>,
): MiniApp {
  if (existing !== null) return structuredClone(existing);
  const blank = blankDraft();
  const restored = isRecord(draftPayload?.miniApp)
    ? (draftPayload.miniApp as unknown as MiniApp)
    : undefined;
  const base = restored !== undefined && Array.isArray(restored.widgets)
    ? {
        ...blank,
        ...restored,
        id: blank.id,
        createdAt: blank.createdAt,
        updatedAt: blank.updatedAt,
      }
    : blank;
  return initialCategoryId !== undefined && restored === undefined
    ? { ...base, categoryId: initialCategoryId }
    : base;
}

// ===========================================================================
// Editor
// ===========================================================================

export function MiniAppEditor(): ReactElement | null {
  const { t } = useTranslation();
  const target = useUIStore((s) => s.miniappEditorTarget);
  const setMiniappEditorTarget = useUIStore((s) => s.setMiniappEditorTarget);
  const setView = useUIStore((s) => s.setView);
  const setLibraryTab = useUIStore((s) => s.setLibraryTab);
  const requestNavigation = useUIStore((s) => s.requestNavigation);
  const setMiniappEditorDirty = useUIStore((s) => s.setMiniappEditorDirty);
  const pendingNavigation = useUIStore((s) => s.pendingNavigation);
  const confirmPendingNavigation = useUIStore(
    (s) => s.confirmPendingNavigation,
  );
  const cancelPendingNavigation = useUIStore((s) => s.cancelPendingNavigation);
  const miniapps = useMiniAppStore((s) => s.miniapps);
  const addMiniApp = useMiniAppStore((s) => s.addMiniApp);
  const updateMiniApp = useMiniAppStore((s) => s.updateMiniApp);
  const commands = useCommandStore((s) => s.commands);

  // The id being edited (`null` while creating). Derived from the target so
  // the rest of the component keeps its id-based contract.
  const editorId =
    target !== null && target.mode === "edit" ? target.miniappId : null;

  const editing = editorId !== null;

  // Create mode carries an optional category NAME pre-fill (the by-category
  // Library view's "+ Создать" flow). Read once below when the opening draft
  // is built; edit mode always ignores it.
  const initialCategoryId =
    target !== null && target.mode === "create"
      ? target.initialCategory
      : undefined;
  const creationDraftId =
    target !== null && target.mode === "create" ? target.draftId : undefined;
  const draftPayload = useCreationDraftStore((state) =>
    creationDraftId === undefined
      ? undefined
      : state.drafts[creationDraftId]?.payload,
  );

  const existing = useMemo(
    () => (editorId === null ? null : miniapps.find((m) => m.id === editorId) ?? null),
    [editorId, miniapps],
  );

  // Shared suggestion bases for the metadata Category dropdown and Tags
  // chip editor: union across commands, workflows, AND mini-apps so a
  // category/tag used by any entity is offered everywhere (mirrors
  // CommandEditor's pattern, extended to mini-apps).
  const workflows = useWorkflowStore((s) => s.workflows);
  const categorySuggestions = useMemo(
    () => collectCategoriesFrom(commands, workflows, miniapps),
    [commands, workflows, miniapps],
  );
  const tagSuggestions = useMemo(
    () => collectTagsFrom(commands, workflows, miniapps),
    [commands, workflows, miniapps],
  );

  // Guard against a stale route (edited mini-app deleted, or a bad id): bounce
  // back to the list so we never render an orphaned editor.
  useEffect(() => {
    if (editorId !== null && existing === null) {
      setMiniappEditorTarget(null);
      setLibraryTab("miniapps");
      setView("library");
    }
  }, [editorId, existing, setMiniappEditorTarget, setLibraryTab, setView]);

  const [draft, setDraft] = useState<MiniApp>(() =>
    makeOpeningDraft(existing, initialCategoryId, draftPayload),
  );

  // Fingerprint of the last SAVED (or freshly opened) state. `draft` is
  // compared against it to derive `isDirty`; a successful save re-baselines it
  // so saving clears the unsaved-changes guard without leaving the editor.
  const [baseline, setBaseline] = useState<string>(() =>
    fingerprintDraft(
      makeOpeningDraft(existing, initialCategoryId, draftPayload),
    ),
  );
  const [assistantMessages, setAssistantMessages] = useState<
    AssistantChatMessage[]
  >(() => {
    const messages = isRecord(draftPayload)
      ? draftPayload.assistantMessages
      : undefined;
    return Array.isArray(messages)
      ? messages.filter(isAssistantChatMessage)
      : [];
  });
  const creationPayload = useMemo(
    () =>
      creationDraftId === undefined
        ? null
        : toCreationPayload({ miniApp: draft, assistantMessages }),
    [assistantMessages, creationDraftId, draft],
  );
  useCreationDraftAutosave({
    kind: "miniapp",
    draftId: creationDraftId,
    payload: creationPayload ?? {},
    enabled: creationPayload !== null,
  });
  useFinishCreationDraftTransition(creationDraftId);

  // Which mini-app the current draft was baselined from. Keyed on the ID, NOT
  // the object identity: `existing` is derived from the `miniapps` array, so a
  // concurrent store write (e.g. `markMiniAppRun` from an open runner) yields a
  // new object for the SAME mini-app. Re-baselining on that identity change
  // would silently discard the user's in-progress edits.
  const baselinedIdRef = useRef<string | null>(editorId);

  useEffect(() => {
    if (baselinedIdRef.current === editorId) return;
    baselinedIdRef.current = editorId;
    const next = existing ? structuredClone(existing) : blankDraft();
    setDraft(next);
    setBaseline(fingerprintDraft(next));
  }, [editorId, existing]);

  const isDirty = useMemo(
    () => fingerprintDraft(draft) !== baseline,
    [draft, baseline],
  );

  // ---------------------------------------------------------------
  // Undo / redo. A bounded stack of whole-draft snapshots: the draft is a
  // small plain object, so snapshotting it is cheaper and far less
  // error-prone than an inverse-operation log.
  //
  // `pushHistory(key)` records the CURRENT draft as the state to return to,
  // and is called BEFORE a mutation. Consecutive pushes carrying the same
  // `key` coalesce into one entry, so typing a label is a single undo step
  // rather than one per keystroke. Any differently-keyed action (selecting
  // another widget, dragging, adding, deleting) ends the run.
  // ---------------------------------------------------------------
  const [undoStack, setUndoStack] = useState<MiniApp[]>([]);
  const [redoStack, setRedoStack] = useState<MiniApp[]>([]);
  const lastPushKeyRef = useRef<string | null>(null);

  const pushHistory = useCallback(
    (key?: string): void => {
      if (key !== undefined && lastPushKeyRef.current === key) return;
      lastPushKeyRef.current = key ?? null;
      setUndoStack((stack) => {
        const next = [...stack, structuredClone(draft)];
        return next.length > UNDO_LIMIT ? next.slice(-UNDO_LIMIT) : next;
      });
      setRedoStack([]);
    },
    [draft],
  );

  const handleUndo = useCallback((): void => {
    setUndoStack((stack) => {
      const previous = stack[stack.length - 1];
      if (previous === undefined) return stack;
      setRedoStack((redo) => [...redo, structuredClone(draft)]);
      setDraft(previous);
      lastPushKeyRef.current = null;
      return stack.slice(0, -1);
    });
  }, [draft]);

  const handleRedo = useCallback((): void => {
    setRedoStack((stack) => {
      const next = stack[stack.length - 1];
      if (next === undefined) return stack;
      setUndoStack((undo) => [...undo, structuredClone(draft)]);
      setDraft(next);
      lastPushKeyRef.current = null;
      return stack.slice(0, -1);
    });
  }, [draft]);

  const canUndo = undoStack.length > 0;
  const canRedo = redoStack.length > 0;

  // Opening a different mini-app starts a fresh history — an undo must never
  // restore a draft belonging to another entity.
  useEffect(() => {
    setUndoStack([]);
    setRedoStack([]);
    lastPushKeyRef.current = null;
  }, [editorId]);

  // Publish the dirty flag so `requestNavigation` can defer a sidebar click
  // into `pendingNavigation` and this view can raise the confirm.
  useEffect(() => {
    setMiniappEditorDirty(isDirty || !editing);
  }, [editing, isDirty, setMiniappEditorDirty]);

  // Leaving the editor for good must never leave a stale dirty flag behind —
  // otherwise the NEXT navigation out of an unrelated editor would be blocked.
  useEffect(() => {
    return () => {
      setMiniappEditorDirty(false);
    };
  }, [setMiniappEditorDirty]);

  // The widget currently selected on the canvas (drives the properties panel).
  const [selectedWidgetId, setSelectedWidgetId] = useState<string | null>(null);

  // Which Interface page the canvas is editing. As in the runner, widgets
  // with no assignment are global and remain visible on every page.
  const editorTabs = useMemo(() => draft.tabs ?? [], [draft.tabs]);
  const [editorTabId, setEditorTabId] = useState<string | null>(null);
  useEffect(() => {
    setEditorTabId((current) =>
      current !== null && editorTabs.some((tab) => tab.id === current)
        ? current
        : (editorTabs[0]?.id ?? null),
    );
  }, [editorTabs]);

  const activeEditorTabId = editorTabId ?? editorTabs[0]?.id ?? null;
  const canvasWidgets = useMemo(
    () =>
      editorTabs.length === 0
        ? draft.widgets
        : draft.widgets.filter(
            (widget) =>
              (draft.widgetTabs?.[widget.id] ?? "") === "" ||
              draft.widgetTabs?.[widget.id] === activeEditorTabId,
          ),
    [activeEditorTabId, draft.widgetTabs, draft.widgets, editorTabs.length],
  );
  const activeEditorPanelSize = resolveTabPanelSize(
    activeEditorTabId,
    draft.tabPanelSizes,
    draft.panelSize,
  );
  const resolveCanvasLayout = useCallback(
    (widget: MiniAppWidget): WidgetLayout =>
      resolveWidgetTabLayout(widget, activeEditorTabId, draft.tabLayouts),
    [activeEditorTabId, draft.tabLayouts],
  );

  // Validation issues are computed continuously but only DISPLAYED once the
  // user presses Save — mirroring `CommandForm`'s `showErrors`, so a fresh
  // draft is not covered in red before anything has been attempted.
  const [showErrors, setShowErrors] = useState<boolean>(false);
  const issues = useMemo(() => validateMiniApp(draft), [draft]);

  // The widget queued for deletion, awaiting the confirm dialog.
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  // Whether the Properties modal (name/description/icon/category/tags/os) is
  // open. Deletion of the whole mini-app is no longer offered from the
  // editor — it stays available from the Library list card's context menu.
  const [metaModalOpen, setMetaModalOpen] = useState<boolean>(false);
  // Which header save action opened the Properties modal as part of a save
  // flow (`null` = the modal was opened by the plain Properties button, so
  // its confirm button is "Apply"). A brand-new draft without a name routes
  // Save here instead of flashing the validation plaque.
  const [pendingSaveAction, setPendingSaveAction] = useState<
    "save" | "saveAndClose" | null
  >(null);
  // Armed after the save-mode modal confirms: the metadata is already applied
  // to the draft, and the effect below performs the actual persist on the
  // next render so `issues` (and `persistDraft`) see the post-apply state.
  const [pendingAutoSave, setPendingAutoSave] = useState<
    "save" | "saveAndClose" | null
  >(null);
  const miniAppAssistantContext = useMemo(
    () => buildMiniAppAssistantContext(draft, createAssistantDraftVersion(draft)),
    [draft],
  );
  const [assistantApplyError, setAssistantApplyError] = useState<
    AssistantPatchApplyError | null
  >(null);

  // The bordered main panel — widgets render inside it, and its dimensions
  // drive both the drag clamp bounds and the runner's render size.
  const panelRef = useRef<HTMLDivElement>(null);

  const commandOptions: ReadonlyArray<DropdownOption> = useMemo(
    () => [
      { value: "", label: t("miniapps.editor.selectCommand") },
      ...commands.map((c) => ({ value: c.id, label: getCommandName(c, t) })),
    ],
    [commands, t],
  );

  // Leaving the editor. Routed through `requestNavigation` so a dirty draft
  // parks the target in `pendingNavigation` and raises the confirm below,
  // exactly like the sidebar does. The Library tab is set up front — it is
  // not guarded state, so it is safe to apply even while a navigation is
  // pending confirmation.
  const handleBack = useCallback((): void => {
    setLibraryTab("miniapps");
    requestNavigation("library");
  }, [setLibraryTab, requestNavigation]);

  /**
   * Persist the draft. Returns `true` when it was written, `false` when
   * validation blocked it (in which case the errors become visible and the
   * first offending widget is selected).
   *
   * Save is intentionally never `disabled`: a dead button cannot explain WHY
   * it is blocked. Pressing it reveals the problems instead — the same rule
   * `CommandForm` follows.
   */
  const persistDraft = useCallback((): boolean => {
    if (issues.length > 0) {
      setShowErrors(true);
      const firstWidgetIssue = issues.find((i) => i.widgetId !== undefined);
      if (firstWidgetIssue?.widgetId !== undefined) {
        setSelectedWidgetId(firstWidgetIssue.widgetId);
      }
      return false;
    }
    const name = draft.name.trim();
    const payload = {
      name,
      description: draft.description,
      icon: draft.icon,
      widgets: draft.widgets,
      tabs: draft.tabs,
      widgetTabs: draft.widgetTabs,
      tabLayouts: draft.tabLayouts,
      tabPanelSizes: draft.tabPanelSizes,
      tags: draft.tags,
      categoryId: draft.categoryId,
      favorite: draft.favorite,
      os: draft.os,
      panelSize: draft.panelSize,
    };
    if (editing && existing) {
      updateMiniApp(existing.id, payload);
    } else {
      const created = addMiniApp(payload);
      // Adopt the new id so a subsequent Save updates the same mini-app
      // instead of creating a second one. `baselinedIdRef` is advanced in
      // lockstep so the id-change effect does not treat this as "open a
      // different mini-app" and reset the draft.
      baselinedIdRef.current = created.id;
      setMiniappEditorTarget({ mode: "edit", miniappId: created.id });
    }
    // Re-baseline: the draft as saved becomes the new clean state.
    setBaseline(fingerprintDraft({ ...draft, name }));
    setDraft((d) => ({ ...d, name }));
    setShowErrors(false);
    return true;
  }, [
    issues,
    draft,
    editing,
    existing,
    updateMiniApp,
    addMiniApp,
    setMiniappEditorTarget,
  ]);

  const handleSave = useCallback((): void => {
    // A brand-new draft has no name yet, so it cannot be saved — but a dead
    // "1 problem" plaque explains nothing actionable. Collect the metadata
    // first: the Properties modal opens in save mode and its confirm button
    // (now "Save") applies the metadata AND continues the save.
    if (!editing && draft.name.trim() === "") {
      setPendingSaveAction("save");
      setMetaModalOpen(true);
      return;
    }
    if (!persistDraft()) return;
    if (creationDraftId !== undefined) {
      useCreationDraftStore.getState().removeDraft(creationDraftId);
    }
    Message.success(t("miniapps.editor.saved"));
  }, [creationDraftId, editing, draft.name, persistDraft, t]);

  const handleSaveAndClose = useCallback((): void => {
    // Same collect-metadata-first flow as `handleSave` — after the modal
    // confirms, the deferred save below navigates out of the editor.
    if (!editing && draft.name.trim() === "") {
      setPendingSaveAction("saveAndClose");
      setMetaModalOpen(true);
      return;
    }
    if (!persistDraft()) return;
    if (creationDraftId !== undefined) {
      useCreationDraftStore.getState().removeDraft(creationDraftId);
    }
    Message.success(t("miniapps.editor.saved"));
    // The draft is clean now, so this navigates straight through the guard.
    // `setMiniappEditorDirty(false)` runs from the effect on the next render;
    // navigate imperatively to avoid depending on that ordering.
    setMiniappEditorDirty(false);
    setMiniappEditorTarget(null);
    setLibraryTab("miniapps");
    setView("library");
  }, [
    creationDraftId,
    editing,
    draft.name,
    persistDraft,
    t,
    setMiniappEditorDirty,
    setMiniappEditorTarget,
    setLibraryTab,
    setView,
  ]);

  // Finish a save that was routed through the save-mode Properties modal.
  // The modal already applied its metadata to the draft, so by the time this
  // effect runs `issues` are fresh and `persistDraft` validates the
  // post-apply draft — remaining widget problems surface through the normal
  // plaque path instead of being silently swallowed.
  useEffect(() => {
    if (pendingAutoSave === null) return;
    const action = pendingAutoSave;
    setPendingAutoSave(null);
    if (!persistDraft()) return;
    if (creationDraftId !== undefined) {
      useCreationDraftStore.getState().removeDraft(creationDraftId);
    }
    Message.success(t("miniapps.editor.saved"));
    if (action === "saveAndClose") {
      // The draft is clean now, so this navigates straight through the
      // unsaved-changes guard — same contract as `handleSaveAndClose`.
      setMiniappEditorDirty(false);
      setMiniappEditorTarget(null);
      setLibraryTab("miniapps");
      setView("library");
    }
  }, [
    creationDraftId,
    pendingAutoSave,
    persistDraft,
    t,
    setMiniappEditorDirty,
    setMiniappEditorTarget,
    setLibraryTab,
    setView,
  ]);

  // Metadata edits coalesce per patched key, so typing a description is one
  // undo step. `historyKey` lets a caller override the coalescing bucket.
  const updateDraft = useCallback(
    (patch: Partial<MiniApp>, historyKey?: string): void => {
      pushHistory(historyKey ?? `draft:${Object.keys(patch).join(",")}`);
      setDraft((d) => ({ ...d, ...patch }));
    },
    [pushHistory],
  );

  const updateWidget = (
    id: string,
    updater: (w: MiniAppWidget) => MiniAppWidget,
    historyKey?: string,
  ): void => {
    pushHistory(historyKey ?? `widget:${id}`);
    setDraft((d) => ({
      ...d,
      widgets: d.widgets.map((w) => (w.id === id ? updater(w) : w)),
    }));
  };

  const applyAssistantPatch = useCallback(
    (
      patch: AssistantPatch,
    ): {
      ok: boolean;
      error?: AssistantPatchApplyError;
      details?: string;
    } => {
      const result = applyAssistantPatchToMiniApp(patch, draft);
      if (!result.ok) {
        setAssistantApplyError(result.error);
        return { ok: false, error: result.error, details: result.details };
      }
      const issues = validateMiniApp(result.value);
      if (issues.length > 0) {
        setAssistantApplyError("invalidValue");
        // Feed the semantic validator's field paths back to the model: they
        // are exactly what `validateMiniApp` would highlight in the editor.
        const capped = issues.slice(0, 8);
        const details =
          capped
            .map((issue) => `${issue.widgetId ?? "miniapp"}.${issue.field}`)
            .join(", ") + (issues.length > capped.length ? ", …" : "");
        return { ok: false, error: "invalidValue", details };
      }
      updateDraft(result.value);
      setAssistantApplyError(null);
      return { ok: true };
    },
    [draft, updateDraft],
  );

  // Layout mutations from the numeric fields and the arrow-nudge shortcut.
  // The pointer drags push their own single snapshot at pointer-DOWN and pass
  // `trackHistory: false` for every intermediate move, so a whole drag is one
  // undo step rather than one per pixel.
  const updateWidgetLayout = useCallback((
    id: string,
    patch: Partial<WidgetLayout>,
    trackHistory = true,
  ): void => {
    if (trackHistory) pushHistory(`layout:${id}`);
    if (activeEditorTabId !== null) {
      setDraft((d) => {
        const widget = d.widgets.find((w) => w.id === id);
        if (widget === undefined) return d;
        const current = resolveWidgetTabLayout(
          widget,
          activeEditorTabId,
          d.tabLayouts,
        );
        const tabLayouts = { ...(d.tabLayouts ?? {}) };
        tabLayouts[activeEditorTabId] = {
          ...(tabLayouts[activeEditorTabId] ?? {}),
          [id]: { ...current, ...patch },
        };
        return { ...d, tabLayouts };
      });
      return;
    }
    setDraft((d) => ({
      ...d,
      widgets: d.widgets.map((w) =>
        w.id === id ? { ...w, layout: { ...w.layout, ...patch } } : w,
      ),
    }));
  }, [activeEditorTabId, pushHistory]);

  // Deleting a widget throws away a whole configured action / status / mapping
  // block and there is no undo, so both delete affordances (the canvas `×` and
  // the properties-panel danger button) route through a confirm — except a
  // PRISTINE widget (freshly added, nothing configured, position ignored),
  // which has nothing to lose and is removed immediately.
  const requestRemoveWidget = useCallback(
    (id: string): void => {
      const widget = draft.widgets.find((w) => w.id === id);
      if (widget !== undefined && isPristineWidget(widget)) {
        pushHistory();
        setDraft((d) => {
          const widgetTabs = { ...(d.widgetTabs ?? {}) };
          delete widgetTabs[id];
          const tabLayouts = { ...(d.tabLayouts ?? {}) };
          for (const [tabId, layouts] of Object.entries(tabLayouts)) {
            if (!(id in layouts)) continue;
            const next = { ...layouts };
            delete next[id];
            tabLayouts[tabId] = next;
          }
          return {
            ...d,
            widgets: d.widgets.filter((w) => w.id !== id),
            widgetTabs,
            tabLayouts,
          };
        });
        setSelectedWidgetId((cur) => (cur === id ? null : cur));
        return;
      }
      setPendingDeleteId(id);
    },
    [draft.widgets, pushHistory],
  );

  const confirmRemoveWidget = (): void => {
    const id = pendingDeleteId;
    setPendingDeleteId(null);
    if (id === null) return;
    pushHistory();
    setDraft((d) => {
      const widgetTabs = { ...(d.widgetTabs ?? {}) };
      delete widgetTabs[id];
      const tabLayouts = { ...(d.tabLayouts ?? {}) };
      for (const [tabId, layouts] of Object.entries(tabLayouts)) {
        if (!(id in layouts)) continue;
        const next = { ...layouts };
        delete next[id];
        tabLayouts[tabId] = next;
      }
      return {
        ...d,
        widgets: d.widgets.filter((w) => w.id !== id),
        widgetTabs,
        tabLayouts,
      };
    });
    setSelectedWidgetId((cur) => (cur === id ? null : cur));
  };

  const pendingDeleteWidget = useMemo(
    () =>
      pendingDeleteId === null
        ? null
        : draft.widgets.find((w) => w.id === pendingDeleteId) ?? null,
    [draft.widgets, pendingDeleteId],
  );

  // Click-to-add from the palette: place at a cascade offset so successive
  // adds don't stack identically. A dropped widget takes the cursor position.
  const addWidget = (kind: MiniAppWidget["kind"]): void => {
    const offset = draft.widgets.length * GRID_SIZE;
    const base = makeWidgetAt(kind, 16 + offset, 16 + offset);
    const widget: MiniAppWidget = {
      ...base,
      layout: clampLayoutToPanel(
        base.layout,
        activeEditorPanelSize,
        minWidgetHeightFor(kind),
      ),
    };
    pushHistory();
    setDraft((d) => ({
      ...d,
      widgets: [...d.widgets, widget],
      widgetTabs:
        activeEditorTabId === null
          ? d.widgetTabs
          : { ...(d.widgetTabs ?? {}), [widget.id]: activeEditorTabId },
      tabLayouts:
        activeEditorTabId === null
          ? d.tabLayouts
          : {
              ...(d.tabLayouts ?? {}),
              [activeEditorTabId]: {
                ...(d.tabLayouts?.[activeEditorTabId] ?? {}),
                [widget.id]: widget.layout,
              },
            },
    }));
    setSelectedWidgetId(widget.id);
  };

  const selectedWidget = useMemo(
    () => draft.widgets.find((w) => w.id === selectedWidgetId) ?? null,
    [draft.widgets, selectedWidgetId],
  );

  // Clone the selected widget (fresh id, offset one grid step). Configuring a
  // six-button panel otherwise means filling the action editor six times.
  const duplicateSelectedWidget = useCallback((): void => {
    const source = draft.widgets.find((w) => w.id === selectedWidgetId);
    if (source === undefined) return;
    const clone = duplicateWidget(
      { ...source, layout: resolveCanvasLayout(source) },
      activeEditorPanelSize,
    );
    pushHistory();
    setDraft((d) => ({
      ...d,
      widgets: [...d.widgets, clone],
      widgetTabs:
        activeEditorTabId === null
          ? d.widgetTabs
          : { ...(d.widgetTabs ?? {}), [clone.id]: activeEditorTabId },
      tabLayouts:
        activeEditorTabId === null
          ? d.tabLayouts
          : {
              ...(d.tabLayouts ?? {}),
              [activeEditorTabId]: {
                ...(d.tabLayouts?.[activeEditorTabId] ?? {}),
                [clone.id]: clone.layout,
              },
            },
    }));
    setSelectedWidgetId(clone.id);
  }, [
    activeEditorTabId,
    activeEditorPanelSize,
    resolveCanvasLayout,
    draft.widgets,
    selectedWidgetId,
    pushHistory,
  ]);

  // Arrow-key nudge for the selected widget: 1px, or one grid step with Shift.
  const nudgeSelectedWidget = useCallback(
    (dx: number, dy: number): void => {
      const widget = draft.widgets.find((w) => w.id === selectedWidgetId);
      if (widget === undefined) return;
      const current = resolveCanvasLayout(widget);
      const next = clampLayoutToPanel(
        {
          ...current,
          x: current.x + dx,
          y: current.y + dy,
        },
        activeEditorPanelSize,
        minWidgetHeightFor(widget.kind),
      );
      if (next.x === current.x && next.y === current.y) return;
      // Coalesce a held arrow key into one undo entry per widget.
      pushHistory(`nudge:${widget.id}`);
      updateWidgetLayout(widget.id, next, false);
    },
    [
      activeEditorPanelSize,
      resolveCanvasLayout,
      draft.widgets,
      selectedWidgetId,
      updateWidgetLayout,
      pushHistory,
    ],
  );

  // ---------------------------------------------------------------
  // Palette → canvas drop.
  //
  // The drop handler is bound to the CANVAS, not just the panel: a drop that
  // lands slightly outside the bordered rectangle used to be a silent no-op
  // with no explanation. Now the cursor position is projected into panel
  // coordinates and clamped, so an off-target drop places the widget at the
  // nearest legal spot inside the panel instead of doing nothing.
  //
  // `dragDepth` counts dragenter/dragleave pairs: entering a CHILD element
  // fires `dragleave` on the parent, so a naive boolean flickers the
  // drop-target highlight. The counter is the standard fix.
  // ---------------------------------------------------------------
  const [dragDepth, setDragDepth] = useState<number>(0);
  const isDragActive = dragDepth > 0;

  const hasWidgetPayload = (event: ReactDragEvent<HTMLDivElement>): boolean =>
    event.dataTransfer.types.includes(DRAG_MIME);

  const onCanvasDragEnter = (event: ReactDragEvent<HTMLDivElement>): void => {
    if (!hasWidgetPayload(event)) return;
    event.preventDefault();
    setDragDepth((depth) => depth + 1);
  };

  const onCanvasDragLeave = (event: ReactDragEvent<HTMLDivElement>): void => {
    if (!hasWidgetPayload(event)) return;
    setDragDepth((depth) => Math.max(0, depth - 1));
  };

  const onCanvasDragOver = (event: ReactDragEvent<HTMLDivElement>): void => {
    if (!hasWidgetPayload(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };

  const onCanvasDrop = (event: ReactDragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    setDragDepth(0);
    const payload = parseWidgetPayload(event.dataTransfer.getData(DRAG_MIME));
    if (payload === null) return;
    const panel = panelRef.current;
    const base = makeWidget(payload.kind);
    let x = 16;
    let y = 16;
    if (panel !== null) {
      const rect = panel.getBoundingClientRect();
      // Coordinates relative to the PANEL even when the pointer is outside
      // it; `clampLayoutToPanel` below pulls the result back inside.
      x = event.clientX - rect.left - Math.round(base.layout.w / 2);
      y = event.clientY - rect.top - Math.round(base.layout.h / 2);
    }
    const dropped = makeWidgetAt(payload.kind, x, y);
    const widget: MiniAppWidget = {
      ...dropped,
      layout: clampLayoutToPanel(
        dropped.layout,
        activeEditorPanelSize,
        minWidgetHeightFor(payload.kind),
      ),
    };
    pushHistory();
    setDraft((d) => ({
      ...d,
      widgets: [...d.widgets, widget],
      widgetTabs:
        activeEditorTabId === null
          ? d.widgetTabs
          : { ...(d.widgetTabs ?? {}), [widget.id]: activeEditorTabId },
      tabLayouts:
        activeEditorTabId === null
          ? d.tabLayouts
          : {
              ...(d.tabLayouts ?? {}),
              [activeEditorTabId]: {
                ...(d.tabLayouts?.[activeEditorTabId] ?? {}),
                [widget.id]: widget.layout,
              },
            },
    }));
    setSelectedWidgetId(widget.id);
  };

  // Pointer-capture drag-to-move for a panel widget. Copies the Terminal
  // split-handle pattern: capture the pointer on the widget, translate each
  // `pointermove`'s delta into a snapped + clamped new `layout.x/y`, release on
  // up/cancel. Width/height are read once at pointer-down and never change
  // during a move, so the clamp bounds stay correct. Widgets are clamped to
  // stay within the panel (`panelSize`), not the surrounding canvas.
  const onWidgetPointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
    widget: MiniAppWidget,
  ): void => {
    if (event.button !== 0) return;
    event.stopPropagation();
    setSelectedWidgetId(widget.id);
    const target = event.currentTarget;
    capturePointer(target, event.pointerId);
    const startX = event.clientX;
    const startY = event.clientY;
    const orig = resolveCanvasLayout(widget);
    const panelW = activeEditorPanelSize.w;
    const panelH = activeEditorPanelSize.h;
    // One snapshot for the WHOLE drag: taken here, before the first move, so
    // a single undo returns the widget to where the drag started.
    pushHistory();

    const onMove = (moveEvent: PointerEvent): void => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      const maxX = Math.max(0, panelW - orig.w);
      const maxY = Math.max(0, panelH - orig.h);
      updateWidgetLayout(
        widget.id,
        {
          x: clamp(snap(orig.x + dx), 0, maxX),
          y: clamp(snap(orig.y + dy), 0, maxY),
        },
        false,
      );
    };
    const onUp = (upEvent: PointerEvent): void => {
      releasePointer(target, upEvent.pointerId);
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", onUp);
      target.removeEventListener("pointercancel", onUp);
    };
    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", onUp);
    target.addEventListener("pointercancel", onUp);
  };

  // Resize the main panel via the bottom-right corner handle. Same
  // pointer-capture pattern as a widget move: capture on down, snap each
  // move delta to the grid, clamp to the minimum size (200×160), release on
  // up/cancel. Width/height update `draft.panelSize`.
  const onPanelResizeStart = (event: ReactPointerEvent<HTMLDivElement>): void => {
    event.preventDefault();
    event.stopPropagation();
    if (event.button !== 0) return;
    const target = event.currentTarget;
    capturePointer(target, event.pointerId);
    const startX = event.clientX;
    const startY = event.clientY;
    const origW = activeEditorPanelSize.w;
    const origH = activeEditorPanelSize.h;
    // One snapshot for the whole panel resize (including the widget re-clamp
    // it triggers), so a single undo restores both.
    pushHistory();

    const onMove = (moveEvent: PointerEvent): void => {
      const dw = moveEvent.clientX - startX;
      const dh = moveEvent.clientY - startY;
      const snappedW = snap(origW + dw);
      const snappedH = snap(origH + dh);
      const clampedW = Math.max(MIN_PANEL_WIDTH, snappedW);
      const clampedH = Math.max(MIN_PANEL_HEIGHT, snappedH);
      // Shrinking the panel must pull every widget back inside it, or the
      // widgets are stranded outside the border (and clipped in the runner,
      // which renders the panel at exactly `panelSize`).
      const panelSize: PanelSize = { w: clampedW, h: clampedH };
      setDraft((d) => {
        const activeId = activeEditorTabId;
        if (activeId === null) {
          return {
            ...d,
            panelSize,
            widgets: clampWidgetsToPanel(d.widgets, panelSize),
          };
        }
        const currentLayouts = d.tabLayouts?.[activeId] ?? {};
        const visible = d.widgets.filter(
          (widget) =>
            (d.widgetTabs?.[widget.id] ?? "") === "" ||
            d.widgetTabs?.[widget.id] === activeId,
        );
        const nextLayouts = { ...currentLayouts };
        for (const widget of visible) {
          nextLayouts[widget.id] = clampLayoutToPanel(
            resolveWidgetTabLayout(widget, activeId, d.tabLayouts),
            panelSize,
            minWidgetHeightFor(widget.kind),
          );
        }
        return {
          ...d,
          tabPanelSizes: { ...(d.tabPanelSizes ?? {}), [activeId]: panelSize },
          tabLayouts: { ...(d.tabLayouts ?? {}), [activeId]: nextLayouts },
        };
      });
    };
    const onUp = (upEvent: PointerEvent): void => {
      releasePointer(target, upEvent.pointerId);
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", onUp);
      target.removeEventListener("pointercancel", onUp);
    };
    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", onUp);
    target.addEventListener("pointercancel", onUp);
  };

  // Resize a widget via one of its four corner handles. Same pointer-capture
  // pattern as a panel resize and a widget move: capture on down, snap each
  // move delta to the grid, clamp size to the minimum and position to the
  // non-negative quadrant, release on up/cancel. For the nw/ne/sw handles the
  // dragged corner moves while the opposite corner stays fixed: x/y shift by
  // the change in width/height (`orig.x + (orig.w - newW)`), so when the size
  // clamps at its minimum the position stops moving too — no jump.
  const onWidgetResizeStart = (
    event: ReactPointerEvent<HTMLDivElement>,
    widgetId: string,
    handle: ResizeHandle,
  ): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const widget = draft.widgets.find((w) => w.id === widgetId);
    if (widget === undefined) {
      return;
    }
    const target = event.currentTarget;
    capturePointer(target, event.pointerId);
    const startX = event.clientX;
    const startY = event.clientY;
    const orig = resolveCanvasLayout(widget);
    const panel = activeEditorPanelSize;
    const minH = minWidgetHeightFor(widget.kind);
    // Which edges the dragged corner sits on. The handle's corner is the one
    // that moves; the opposite corner stays put.
    const leftEdge = handle === "nw" || handle === "sw";
    const topEdge = handle === "nw" || handle === "ne";
    // Upper size bound. Dragging a right/bottom edge can only grow until the
    // widget touches the panel border; dragging a left/top edge grows toward
    // x=0 / y=0, so the bound is the fixed opposite edge's coordinate.
    const maxW = leftEdge
      ? Math.max(MIN_WIDGET_W, orig.x + orig.w)
      : Math.max(MIN_WIDGET_W, panel.w - orig.x);
    const maxH = topEdge
      ? Math.max(minH, orig.y + orig.h)
      : Math.max(minH, panel.h - orig.y);
    // One snapshot for the whole resize gesture.
    pushHistory();

    const onMove = (moveEvent: PointerEvent): void => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      const rawW = leftEdge ? orig.w - dx : orig.w + dx;
      const rawH = topEdge ? orig.h - dy : orig.h + dy;
      const newW = clamp(snap(rawW), MIN_WIDGET_W, maxW);
      const newH = clamp(snap(rawH), minH, maxH);
      // For a left/top edge, the dragged corner moves and the opposite corner
      // stays fixed: x shifts by the width delta. When the size is clamped at
      // either bound, newW/newH stop changing, so x/y stop moving too.
      const newX = leftEdge
        ? Math.max(0, snap(orig.x + (orig.w - newW)))
        : orig.x;
      const newY = topEdge
        ? Math.max(0, snap(orig.y + (orig.h - newH)))
        : orig.y;
      updateWidgetLayout(
        widgetId,
        { x: newX, y: newY, w: newW, h: newH },
        false,
      );
    };
    const onUp = (upEvent: PointerEvent): void => {
      releasePointer(target, upEvent.pointerId);
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", onUp);
      target.removeEventListener("pointercancel", onUp);
    };
    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", onUp);
    target.addEventListener("pointercancel", onUp);
  };

  // ---------------------------------------------------------------
  // Editor-scoped keyboard shortcuts, bound on `document` so the canvas need
  // not be focused (the same contract `WorkflowCanvas` uses):
  //   Ctrl/Cmd+Z            undo
  //   Ctrl/Cmd+Shift+Z, ^Y  redo
  //   Ctrl/Cmd+D            duplicate the selected widget
  //   Delete / Backspace    delete the selected widget (via the confirm)
  //   Arrow keys            nudge 1px; Shift+Arrow nudges one grid step
  //
  // Every branch is suppressed while the event originates in a text-editing
  // control, so none of them hijacks ordinary typing, and while a confirm
  // dialog is open, so Delete cannot queue a second deletion behind the first.
  // ---------------------------------------------------------------
  const modalOpen =
    pendingDeleteId !== null ||
    pendingNavigation !== null ||
    metaModalOpen;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (isEditableTarget(event.target)) return;
      if (modalOpen) return;

      if (event.ctrlKey || event.metaKey) {
        // Undo/redo/duplicate are physical-key shortcuts. `event.code` keeps
        // them working when a non-Latin layout changes `event.key`.
        const isZKey = event.code === "KeyZ";
        const isYKey = event.code === "KeyY";
        if (isZKey || isYKey) {
          event.preventDefault();
          const wantRedo = isYKey || event.shiftKey;
          if (wantRedo) {
            handleRedo();
          } else {
            handleUndo();
          }
          return;
        }
        if (event.code === "KeyD" && selectedWidgetId !== null) {
          event.preventDefault();
          duplicateSelectedWidget();
        }
        return;
      }

      if (selectedWidgetId === null) return;

      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        requestRemoveWidget(selectedWidgetId);
        return;
      }

      const step = event.shiftKey ? GRID_SIZE : 1;
      switch (event.key) {
        case "ArrowLeft":
          event.preventDefault();
          nudgeSelectedWidget(-step, 0);
          break;
        case "ArrowRight":
          event.preventDefault();
          nudgeSelectedWidget(step, 0);
          break;
        case "ArrowUp":
          event.preventDefault();
          nudgeSelectedWidget(0, -step);
          break;
        case "ArrowDown":
          event.preventDefault();
          nudgeSelectedWidget(0, step);
          break;
        default:
          break;
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [
    modalOpen,
    selectedWidgetId,
    handleUndo,
    handleRedo,
    duplicateSelectedWidget,
    nudgeSelectedWidget,
    requestRemoveWidget,
  ]);

  // Hover text for the issue-count plaque: every problem in reading order,
  // with widget-scoped ones prefixed by the widget's display label so the
  // tooltip alone answers "what is wrong and where". The per-field hints on
  // the canvas/inspector stay the primary guidance — this is the summary.
  const issueTooltipLabel = useMemo(() => {
    const widgetById = new Map(draft.widgets.map((w) => [w.id, w] as const));
    return issues
      .map((issue) => {
        const message = t(issue.messageKey, issue.params);
        if (issue.widgetId === undefined) return message;
        const widget = widgetById.get(issue.widgetId);
        return widget === undefined
          ? message
          : t("miniapps.editor.validation.issueTooltipWidgetItem", {
              widget: previewLabel(widget, t),
              message,
            });
      })
      .join("\n");
  }, [issues, draft.widgets, t]);

  if (editorId !== null && existing === null) return null;

  const hasErrors = issues.length > 0;

  return (
    <div className="ma-editor">
      <header className="view-header ma-editor__header">
        <div className="ma-editor__title-wrap">
          <button
            type="button"
            className="btn btn--ghost"
            onClick={handleBack}
            aria-label={t("miniapps.editor.back")}
            title={t("miniapps.editor.back")}
          >
            <ArrowLeftIcon />
          </button>
          <h1 className="view-title">
            {editing
              ? t("miniapps.editor.title.edit")
              : t("miniapps.editor.title.create")}
          </h1>
        </div>
        <div className="view-header__actions">
          {showErrors && hasErrors ? (
            <HoverTooltip label={issueTooltipLabel}>
              <span className="ma-editor__issue-count" role="status">
                {t("miniapps.editor.validation.issueCount", {
                  count: issues.length,
                })}
              </span>
            </HoverTooltip>
          ) : null}
          <button
            type="button"
            className="btn command-form__action command-form__action--cancel"
            onClick={handleBack}
          >
            <span className="command-form__action-icon--cancel">
              <CancelIcon />
            </span>
            {t("common.close")}
          </button>
          {isDirty ? (
            <span
              className="ma-editor__dirty-indicator"
              role="status"
              aria-label={t("miniapps.editor.unsavedChanges")}
              title={t("miniapps.editor.unsavedChanges")}
            >
              *
            </span>
          ) : null}
          {/*
           * Save is deliberately NOT disabled when the draft is invalid: a
           * dead button cannot say WHY it is blocked. Clicking reveals every
           * problem and selects the first offending widget. `aria-disabled`
           * conveys the invalid state without swallowing the click — the
           * same contract `CommandForm` uses.
           */}
          <button
            type="button"
            className={`btn btn--ghost command-form__action${
              showErrors && hasErrors ? " command-form__action--invalid" : ""
            }`}
            onClick={handleSave}
            aria-disabled={showErrors && hasErrors}
          >
            <SaveIcon />
            {t("miniapps.editor.save")}
          </button>
          <button
            type="button"
            className={`btn btn--primary command-form__action${
              showErrors && hasErrors ? " command-form__action--invalid" : ""
            }`}
            onClick={handleSaveAndClose}
            aria-disabled={showErrors && hasErrors}
          >
            <SaveIcon />
            {t("miniapps.editor.saveAndClose")}
          </button>
        </div>
      </header>

      <div className="ma-toolbar">
        <span className="ma-toolbar__name">
          {draft.name.trim() === "" ? t("miniapps.editor.untitled") : draft.name}
        </span>
        <button
          type="button"
          className="btn btn--primary"
          onClick={() => setMetaModalOpen(true)}
        >
          {t("miniapps.editor.properties")}
        </button>
        <button
          type="button"
          className="btn btn--ghost btn--icon"
          onClick={handleUndo}
          disabled={!canUndo}
          aria-label={t("miniapps.editor.undo")}
          title={t("miniapps.editor.undo")}
        >
          <UndoIcon />
        </button>
        <button
          type="button"
          className="btn btn--ghost btn--icon"
          onClick={handleRedo}
          disabled={!canRedo}
          aria-label={t("miniapps.editor.redo")}
          title={t("miniapps.editor.redo")}
        >
          <RedoIcon />
        </button>
        <div className="ma-toolbar__spacer" />
      </div>

      <div className="ma-canvas-editor">
        {/* ---- Palette (left) ---- */}
        <aside className="ma-canvas-editor__palette">
          <span className="ma-canvas-editor__pane-title">
            {t("miniapps.editor.palette")}
          </span>
          {/* Real `<button>`s, like the workflow palette's: keyboard-reachable
              (Tab + Enter/Space adds the widget) while `draggable` keeps the
              HTML5 drag path working. */}
          {WIDGET_KINDS.map((kind) => (
            <button
              key={kind}
              type="button"
              className="btn btn--ghost ma-palette__item"
              draggable
              onDragStart={(event) => paletteDragStart(event, kind)}
              onClick={() => addWidget(kind)}
              title={t(`miniapps.editor.widgetTypeHint.${kind}`)}
            >
              {widgetKindGlyph(kind)}
              {t(`miniapps.editor.widgetType.${kind}`)}
            </button>
          ))}
          <p className="form-hint">{t("miniapps.editor.paletteHint")}</p>
        </aside>

        {/* ---- Canvas (center) ---- */}
        {/* Drag handlers sit on the CANVAS, not the panel: a drop just outside
            the bordered rectangle now lands at the nearest legal panel
            position instead of silently doing nothing. */}
        <div
          className={`ma-canvas-editor__canvas${
            isDragActive ? " is-drop-target" : ""
          }`}
          onDragEnter={onCanvasDragEnter}
          onDragLeave={onCanvasDragLeave}
          onDragOver={onCanvasDragOver}
          onDrop={onCanvasDrop}
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setSelectedWidgetId(null);
            }
          }}
        >
          {/* The bordered main panel: widgets live inside it, and the
              bottom-right handle resizes it. The dotted grid stays on the
              canvas container (outside the panel). */}
          {editorTabs.length > 0 ? (
            <div
              className="ma-canvas-tabs"
              role="tablist"
              onClick={(event) => {
                if (event.target === event.currentTarget) {
                  setSelectedWidgetId(null);
                }
              }}
            >
              {editorTabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={activeEditorTabId === tab.id}
                  className={`ma-canvas-tab${
                    activeEditorTabId === tab.id ? " is-active" : ""
                  }`}
                  onClick={() => {
                    setEditorTabId(tab.id);
                    setSelectedWidgetId(null);
                  }}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          ) : null}
          <div
            ref={panelRef}
            className={`ma-canvas-panel${isDragActive ? " is-drop-target" : ""}`}
            style={{
              width: activeEditorPanelSize.w,
              height: activeEditorPanelSize.h,
            }}
            onClick={(event) => {
              if (event.target === event.currentTarget) {
                setSelectedWidgetId(null);
              }
            }}
          >
            {/* The "drag widgets here" affordance stays visible (dimmed) for
                the duration of a drag even once the panel has widgets — it is
                the only thing naming the legal drop target. */}
            {canvasWidgets.length === 0 || isDragActive ? (
              <p
                className={`empty-state ma-canvas__empty${
                  draft.widgets.length > 0 ? " is-overlay" : ""
                }`}
              >
                {t("miniapps.editor.canvasEmpty")}
              </p>
            ) : null}
            {canvasWidgets.map((widget) => {
              const layout = resolveCanvasLayout(widget);
              const isSelected = widget.id === selectedWidgetId;
              const isInvalid = showErrors && hasWidgetIssue(issues, widget.id);
              return (
                <div
                  key={widget.id}
                  className={`ma-canvas-widget${isSelected ? " is-selected" : ""}${
                    isInvalid ? " is-invalid" : ""
                  }`}
                  style={{
                    left: layout.x,
                    top: layout.y,
                    width: layout.w,
                    height: layout.h,
                  }}
                  // Keyboard route into the inspector: without `tabIndex` +
                  // `onFocus` the ONLY way to select a widget is a pointer
                  // drag, which makes the entire properties panel — and every
                  // action, status and mapping field in it — unreachable
                  // without a mouse. Focusing selects; the document-level
                  // shortcuts then handle nudge / duplicate / delete.
                  role="button"
                  tabIndex={0}
                  aria-pressed={isSelected}
                  aria-label={previewLabel(widget, t)}
                  onFocus={() => setSelectedWidgetId(widget.id)}
                  onPointerDown={(event) => onWidgetPointerDown(event, widget)}
                >
                  <WidgetPreview widget={widget} />
                  {isSelected ? (
                    <>
                      <button
                        type="button"
                        className="ma-canvas-widget__delete"
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={(event) => {
                          event.stopPropagation();
                          requestRemoveWidget(widget.id);
                        }}
                        aria-label={t("miniapps.editor.deleteWidget")}
                        title={t("miniapps.editor.deleteWidget")}
                      >
                        <CancelIcon />
                      </button>
                      {(["nw", "ne", "sw", "se"] as const).map((h) => (
                        <div
                          key={h}
                          className={`ma-canvas-widget__resize-handle ma-canvas-widget__resize-handle--${h}`}
                          onPointerDown={(event) =>
                            onWidgetResizeStart(event, widget.id, h)
                          }
                        />
                      ))}
                    </>
                  ) : null}
                </div>
              );
            })}
            {/* Resize handle — bottom-right corner of the panel. */}
            <div
              className="ma-canvas-panel__resize"
              onPointerDown={onPanelResizeStart}
              role="separator"
              aria-orientation="vertical"
              aria-label={t("miniapps.editor.panelSize")}
            />
          </div>
        </div>

  {/* ---- Properties (right) ---- */}
        <PropertiesPanel
          draft={draft}
          activePanelSize={activeEditorPanelSize}
          selectedWidget={selectedWidget}
          selectedWidgetLayout={
            selectedWidget === null ? null : resolveCanvasLayout(selectedWidget)
          }
          commandOptions={commandOptions}
          issues={showErrors ? issues : EMPTY_ISSUES}
          onUpdateDraft={updateDraft}
          onUpdateWidget={updateWidget}
          onUpdateWidgetLayout={updateWidgetLayout}
          onRemoveWidget={requestRemoveWidget}
          onDuplicateWidget={duplicateSelectedWidget}
          onUpdateActivePanelSize={(panelSize) => {
            const activeId = activeEditorTabId;
            if (activeId === null) {
              updateDraft({
                panelSize,
                widgets: clampWidgetsToPanel(draft.widgets, panelSize),
              });
              return;
            }
            const currentLayouts = draft.tabLayouts?.[activeId] ?? {};
            const nextLayouts = { ...currentLayouts };
            for (const widget of canvasWidgets) {
              nextLayouts[widget.id] = clampLayoutToPanel(
                resolveWidgetTabLayout(widget, activeId, draft.tabLayouts),
                panelSize,
                minWidgetHeightFor(widget.kind),
              );
            }
            updateDraft({
              tabPanelSizes: {
                ...(draft.tabPanelSizes ?? {}),
                [activeId]: panelSize,
              },
              tabLayouts: {
                ...(draft.tabLayouts ?? {}),
                [activeId]: nextLayouts,
              },
            });
          }}
        />
      </div>

      {metaModalOpen ? (
        <MiniAppMetaModal
          initial={{
            name: draft.name,
            description: draft.description,
            icon: draft.icon,
            categoryId: draft.categoryId,
            tags: draft.tags,
            os: draft.os,
          }}
          categorySuggestions={categorySuggestions}
          tagSuggestions={tagSuggestions}
          saveMode={pendingSaveAction !== null}
          onSave={(meta) => {
            const action = pendingSaveAction;
            setMetaModalOpen(false);
            setPendingSaveAction(null);
            updateDraft(meta);
            if (action !== null) setPendingAutoSave(action);
          }}
          onClose={() => {
            setMetaModalOpen(false);
            setPendingSaveAction(null);
          }}
        />
      ) : null}

      {/* Unsaved-changes guard: raised whenever `requestNavigation` deferred a
          target because the draft is dirty (the ← button and every sidebar
          item both route through it). */}
      <ConfirmDialog
        open={pendingNavigation !== null}
        title={t("miniapps.editor.unsavedTitle")}
        message={t("miniapps.editor.unsavedMessage")}
        confirmLabel={
          creationDraftId === undefined
            ? t("miniapps.editor.unsavedConfirm")
            : t("creationDrafts.discard")
        }
        danger
        onConfirm={() => {
          if (creationDraftId !== undefined) {
            useCreationDraftStore.getState().removeDraft(creationDraftId);
          }
          confirmPendingNavigation();
        }}
        extraAction={{
          label: t("creationDrafts.saveAndLeave"),
          onClick: confirmPendingNavigation,
        }}
        onCancel={cancelPendingNavigation}
      />

      {/* Widget deletion is unrecoverable (no undo), so it is confirmed. */}
      <ConfirmDialog
        open={pendingDeleteWidget !== null}
        title={t("miniapps.editor.deleteWidgetConfirmTitle")}
        message={t("miniapps.editor.deleteWidgetConfirm", {
          label:
            pendingDeleteWidget !== null
              ? previewLabel(pendingDeleteWidget, t)
              : "",
          kind:
            pendingDeleteWidget !== null
              ? t(`miniapps.editor.widgetType.${pendingDeleteWidget.kind}`)
              : "",
        })}
        confirmLabel={t("common.delete")}
        danger
        onConfirm={confirmRemoveWidget}
        onCancel={() => setPendingDeleteId(null)}
      />

      <AssistantPanel
          target="miniapp"
          objectId={editorId}
          draftVersion={miniAppAssistantContext.draftVersion}
          context={miniAppAssistantContext}
          title={t("assistant.title")}
          onApplyPatch={applyAssistantPatch}
          sessionKey={
            creationDraftId === undefined
              ? undefined
              : `miniapp:creation-draft:${creationDraftId}`
          }
          initialMessages={assistantMessages}
          onMessagesChange={
            creationDraftId === undefined
              ? undefined
              : (messages) => {
                  setAssistantMessages((current) =>
                    JSON.stringify(current) === JSON.stringify(messages)
                      ? current
                      : messages,
                  );
                }
          }
      />
      {assistantApplyError !== null ? (
        <p className="assistant-panel__error" role="alert">
          {t("assistant.applyFailed")}
        </p>
      ) : null}
    </div>
  );
}

/** Stable empty issue list, so hiding errors never allocates a new array (and
 *  therefore never busts the properties panel's memoisation). */
const EMPTY_ISSUES: ReadonlyArray<MiniAppValidationIssue> = [];

// ===========================================================================
// Canvas widget preview (WYSIWYG)
// ===========================================================================

/** Frozen artifact context for a canvas preview: the editor has no runtime
 *  values, so every artifact reference renders as its literal `${name}`
 *  template and no artifact input is wired to anything. Module-level
 *  constants, so the objects are referentially stable across renders. */
const PREVIEW_ARTIFACT_VALUES: Record<string, string> = {};
const PREVIEW_ARTIFACT_NAMES: ReadonlySet<string> = new Set<string>();
const PREVIEW_VALUES_MAP: ReadonlyMap<string, string> = new Map<
  string,
  string
>();
const PREVIEW_ARTIFACT_SPECS: ReadonlyArray<never> = [];
const noopArtifactChange = (): void => {};

/**
 * WYSIWYG preview of a widget on the editor canvas.
 *
 * Renders the REAL runtime `MiniAppWidget` — a toggle looks like a toggle, a
 * status widget shows its badge, an artifact shows its input — instead of the
 * generic glyph + label box the canvas used to draw. Without this the author
 * cannot see what they are building without saving, navigating to the list and
 * pressing Run.
 *
 * `.ma-canvas-widget__preview` sets `pointer-events: none` on the rendered
 * body, so clicks/drags land on the wrapper (select + move) and no preview
 * control can actually fire an action from the editor. Status results are
 * never supplied, so every status renders its `idle` state — the editor does
 * not poll.
 */
function WidgetPreview({ widget }: { widget: MiniAppWidget }): ReactElement {
  return (
    <span className="ma-canvas-widget__preview" aria-hidden="true">
      <MiniAppWidgetView
        widget={widget}
        artifactValues={PREVIEW_ARTIFACT_VALUES}
        onArtifactChange={noopArtifactChange}
        artifactNames={PREVIEW_ARTIFACT_NAMES}
        valuesMap={PREVIEW_VALUES_MAP}
        executionValues={PREVIEW_ARTIFACT_VALUES}
        artifactSpecs={PREVIEW_ARTIFACT_SPECS}
        // The canvas preview is inert (`pointer-events: none` — see this
        // component's own doc comment), so no action can ever fire here; an
        // untagged execution id would be harmless even if one did.
        miniAppId={undefined}
      />
    </span>
  );
}

// ===========================================================================
// Properties panel: metadata (no selection) OR the selected widget's form
// ===========================================================================
// ===========================================================================
// Per-kind widget forms
// ===========================================================================
// ===========================================================================
// Status config (source + interval + mapping) — shared by status + toggle
// ===========================================================================
// ===========================================================================
// HTTP request fields — shared by the status source editor and the action
// editor (the `kind: "http"` variant of both unions carries the same shape)
// ===========================================================================
// ===========================================================================
// Status source editor (commandRef / inline / http)
// ===========================================================================
// ===========================================================================
// Action editor (commandRef / inline / http) — buttons + toggles
// ===========================================================================
// ===========================================================================
// Status mapping editor
// ===========================================================================
