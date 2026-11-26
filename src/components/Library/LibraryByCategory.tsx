// The unified "By categories" Library display mode — the Phase-1 PoC of the
// "projects" display mode (see docs/ideas/projects-mode.md).
//
// One screen groups every entity type (commands / workflows / schedules /
// mini-apps) under its category: each category is an accordion section whose
// body holds per-entity-type subsections built from the SAME card components
// the classic tabs render. Scope is deliberately read/run/edit/delete —
// creation and per-list sorting/pagination stay in the classic tabs.
//
// The category filter for this mode lives in the Library HEADER (see
// `Library.tsx`) and is persisted in `uiStore.libraryCategoryFilter`; this
// component only consumes it.

import { Fragment, useEffect, useMemo, useState } from "react";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { Message } from "@arco-design/web-react";
import {
  deleteCommand as deleteCommandWithHistory,
  duplicateCommand,
} from "../../services/commandActions";
import { deleteWorkflow as deleteWorkflowWithHistory } from "../../services/workflowActions";
import { deleteMiniApp as deleteMiniAppWithHistory } from "../../services/miniappActions";
import {
  listOpenMiniAppWindows,
  openMiniAppWindow,
} from "../../services/miniappWindow";
import {
  runScheduleNow,
  setScheduleEnabled,
  deleteSchedule,
} from "../../services/scheduleActions";
import { triggerCommandRun } from "../../services/commandRunner";
import { triggerWorkflowRun } from "../../services/workflowRunner";
import { useCommandStore } from "../../stores/commandStore";
import { useMiniAppStore } from "../../stores/miniappStore";
import { useMiniAppWindowStore } from "../../stores/miniappWindowStore";
import { useScheduleStore } from "../../stores/scheduleStore";
import { useUIStore } from "../../stores/uiStore";
import { useWorkflowStore } from "../../stores/workflowStore";
import type { Command, MiniApp, Schedule, Workflow } from "../../types";
import { getCommandName } from "../../utils/commandLabels";
import { getMiniAppName } from "../../utils/miniappLabels";
import {
  collectTagsFrom,
  filterCommands,
  globalCommands,
} from "../../utils/commandFilters";
import { filterEntities } from "../../utils/libraryFilters";
import { matchesMiniAppQuery } from "../../utils/miniappFilters";
import { matchesWorkflowQuery } from "../../utils/workflowFilters";
import {
  checkCommandBlockers,
  checkWorkflowBlockers,
} from "../../utils/usageCheck";
import type { DeleteBlocker } from "../../utils/usageCheck";
import {
  sortCommands,
  sortMiniApps,
  sortSchedules,
  sortWorkflows,
} from "../../utils/sortLists";
import { BlockedDeleteDialog } from "../BlockedDeleteDialog/BlockedDeleteDialog";
import { CommandView } from "../CommandView";
import { ConfirmDialog } from "../ConfirmDialog";
import { WorkflowView } from "../WorkflowView";
import { ScheduleCard, ScheduleView } from "../Scheduler";
import { UNCATEGORIZED_FILTER } from "./libraryCategoryFilter";
import { CategoryGroupSection } from "./CategoryGroupSection";
import {
  CommandCard,
  MiniAppCard,
  WorkflowCard,
} from "./LibraryCards";

/** One category's content slices across the four entity types. */
interface CategoryBucket {
  /** Category id, or `""` for the synthetic uncategorized bucket. */
  key: string;
  label: string;
  commands: Command[];
  workflows: Workflow[];
  schedules: Schedule[];
  miniapps: MiniApp[];
}

export function LibraryByCategory({
  categoryFilter,
}: {
  /**
   * Category filter from `uiStore.libraryCategoryFilter`, normalized by the
   * caller against the live category universe (a stale named category
   * degrades to "all", like the per-tab filters do).
   */
  categoryFilter: string;
}): ReactElement {
  const { t } = useTranslation();
  const allCommands = useCommandStore((s) => s.commands);
  const commandFavorites = useCommandStore((s) => s.favorites);
  const toggleCommandFavorite = useCommandStore((s) => s.toggleFavorite);
  const workflows = useWorkflowStore((s) => s.workflows);
  const toggleWorkflowFavorite = useWorkflowStore((s) => s.toggleFavorite);
  const schedules = useScheduleStore((s) => s.schedules);
  const miniapps = useMiniAppStore((s) => s.miniapps);
  const toggleMiniAppFavorite = useMiniAppStore((s) => s.toggleFavorite);
  const setView = useUIStore((s) => s.setView);
  const setCommandEditorTarget = useUIStore((s) => s.setCommandEditorTarget);
  const setCommandEditorDirty = useUIStore((s) => s.setCommandEditorDirty);
  const setEditorWorkflowId = useUIStore((s) => s.setEditorWorkflowId);
  const setMiniappEditorId = useUIStore((s) => s.setMiniappEditorId);
  const setScheduleEditorTarget = useUIStore((s) => s.setScheduleEditorTarget);
  const [query, setQuery] = useState("");
  // Tag filter (chips row). ANY semantics via the shared `filterEntities`,
  // like every classic tab. Schedules carry no tags, so they only respond
  // to the query.
  const [activeTags, setActiveTags] = useState<string[]>([]);
  // Which category sections are collapsed (by category key, "" =
  // uncategorized). Default-open, same contract as the per-tab grouping.
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(
    () => new Set(),
  );
  // Staged deletions — one pending entity per type, plus the blocker list
  // for the commands/workflows blocked-delete dialogs.
  const [pendingCommand, setPendingCommand] = useState<Command | null>(null);
  const [commandBlockers, setCommandBlockers] = useState<DeleteBlocker[]>([]);
  const [pendingWorkflow, setPendingWorkflow] = useState<Workflow | null>(null);
  const [workflowBlockers, setWorkflowBlockers] = useState<DeleteBlocker[]>(
    [],
  );
  const [pendingSchedule, setPendingSchedule] = useState<Schedule | null>(
    null,
  );
  const [pendingMiniApp, setPendingMiniApp] = useState<MiniApp | null>(null);
  // Read-only view modals.
  const [viewCommand, setViewCommand] = useState<Command | null>(null);
  const [viewWorkflow, setViewWorkflow] = useState<Workflow | null>(null);
  const [viewSchedule, setViewSchedule] = useState<Schedule | null>(null);

  // Hydrate the mini-app store (the classic tab owns this in "lists" mode;
  // this view must not depend on that tab having mounted). Idempotent and
  // error-swallowing — safe under Strict Mode, same as the tab's effect.
  useEffect(() => {
    void useMiniAppStore.getState().hydrateFromDb();
  }, []);

  // Reconcile open mini-app windows on mount (same rationale as the
  // Mini-Apps tab — a crashed webview's window must not look "running").
  useEffect(() => {
    let cancelled = false;
    listOpenMiniAppWindows()
      .then((liveIds) => {
        if (!cancelled) useMiniAppWindowStore.getState().reconcile(liveIds);
      })
      .catch((err: unknown) => {
        console.error("failed to reconcile open mini-app windows", err);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Library-visible commands only (workflow-local `scope: "local"` commands
  // stay hidden, exactly like the Commands tab).
  const commands = useMemo(() => globalCommands(allCommands), [allCommands]);

  // Header category filter applied at ENTITY level ("" = all; the
  // uncategorized sentinel = blank/whitespace categoryId; otherwise exact
  // match). Everything below — tag universe, query/tag filtering, buckets —
  // derives from this slice, so the chips row only offers tags that exist
  // inside the selected category.
  const categoryScoped = useMemo(() => {
    const inScope = (categoryId: string | undefined): boolean => {
      if (categoryFilter === "") return true;
      const cat =
        categoryId !== undefined && categoryId.trim() !== "" ? categoryId : "";
      if (categoryFilter === UNCATEGORIZED_FILTER) return cat === "";
      return cat === categoryFilter;
    };
    return {
      commands: commands.filter((c) => inScope(c.categoryId)),
      workflows: workflows.filter((w) => inScope(w.categoryId)),
      schedules: schedules.filter((s) => inScope(s.categoryId)),
      miniapps: miniapps.filter((m) => inScope(m.categoryId)),
    };
  }, [commands, workflows, schedules, miniapps, categoryFilter]);

  // Tag universe across the tagged entity types (schedules have no tags).
  const allTags = useMemo(
    () =>
      collectTagsFrom(
        categoryScoped.commands,
        categoryScoped.workflows,
        categoryScoped.miniapps,
      ),
    [categoryScoped],
  );
  // Drop a selected tag that no longer exists so a stale filter can't hide
  // everything with no way to clear it (same self-healing as the tabs).
  const effectiveTags = useMemo(
    () => activeTags.filter((tag) => allTags.includes(tag)),
    [activeTags, allTags],
  );

  const filtered = useMemo(() => {
    // Same query+tags composition as the classic tabs (category is applied
    // at the bucket level below). Schedules carry no tags, so under an
    // active tag filter they cannot match ANY semantics and drop out —
    // equivalent to feeding `tags: []` through `filterEntities`.
    return {
      commands: filterCommands(
        categoryScoped.commands,
        { query, tags: effectiveTags, category: undefined },
        t,
      ),
      workflows: filterEntities(
        categoryScoped.workflows,
        { query, tags: effectiveTags, category: undefined },
        matchesWorkflowQuery,
      ),
      schedules: categoryScoped.schedules.filter((s) => {
        const q = query.trim().toLowerCase();
        if (effectiveTags.length > 0) return false;
        return q === "" || s.name.toLowerCase().includes(q);
      }),
      miniapps: filterEntities(
        categoryScoped.miniapps,
        { query, tags: effectiveTags, category: undefined },
        (ma, q) => matchesMiniAppQuery(ma, q, t),
      ),
    };
  }, [categoryScoped, query, effectiveTags, t]);

  const buckets = useMemo<CategoryBucket[]>(() => {
    const byKey = new Map<string, CategoryBucket>();
    const bucketFor = (categoryId: string | undefined): CategoryBucket => {
      const key =
        categoryId !== undefined && categoryId.trim() !== ""
          ? categoryId
          : "";
      let bucket = byKey.get(key);
      if (bucket === undefined) {
        bucket = {
          key,
          label: key === "" ? t("listView.uncategorized") : key,
          commands: [],
          workflows: [],
          schedules: [],
          miniapps: [],
        };
        byKey.set(key, bucket);
      }
      return bucket;
    };

    for (const cmd of filtered.commands) bucketFor(cmd.categoryId).commands.push(cmd);
    for (const wf of filtered.workflows) bucketFor(wf.categoryId).workflows.push(wf);
    for (const sch of filtered.schedules) bucketFor(sch.categoryId).schedules.push(sch);
    for (const ma of filtered.miniapps) bucketFor(ma.categoryId).miniapps.push(ma);

    const buckets = [...byKey.values()];
    // Named categories first (case-insensitive), uncategorized last — the
    // same ordering contract as `groupEntitiesByCategory`.
    buckets.sort((a, b) => {
      if (a.key === "") return 1;
      if (b.key === "") return -1;
      return a.label.localeCompare(b.label, undefined, {
        sensitivity: "base",
      });
    });
    // Name-asc inside every slice (PoC contract: no per-list sort controls
    // in this mode). Commands sort by their LOCALIZED name so seed commands
    // order the way they display.
    for (const bucket of buckets) {
      bucket.commands = sortCommands(
        bucket.commands,
        { key: "name", dir: "asc" },
        (cmd) => getCommandName(cmd, t),
      );
      bucket.workflows = sortWorkflows(bucket.workflows, {
        key: "name",
        dir: "asc",
      });
      bucket.schedules = sortSchedules(bucket.schedules, {
        key: "name",
        dir: "asc",
      });
      bucket.miniapps = sortMiniApps(bucket.miniapps, {
        key: "name",
        dir: "asc",
      });
    }
    return buckets;
  }, [filtered, t]);

  const totalEntities =
    commands.length + workflows.length + schedules.length + miniapps.length;
  const visibleCount = buckets.reduce(
    (sum, b) =>
      sum + b.commands.length + b.workflows.length + b.schedules.length + b.miniapps.length,
    0,
  );

  const toggleGroupOpen = (key: string): void => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleTag = (tag: string): void => {
    setActiveTags((prev) =>
      prev.includes(tag) ? prev.filter((t2) => t2 !== tag) : [...prev, tag],
    );
  };

  const filtersActive = query.trim() !== "" || effectiveTags.length > 0;

  const clearFilters = (): void => {
    setQuery("");
    setActiveTags([]);
  };

  // --- Commands -----------------------------------------------------------
  const editCommand = (cmd: Command): void => {
    setCommandEditorDirty(false);
    setCommandEditorTarget({ mode: "edit", commandId: cmd.id });
    setView("command-editor");
  };
  const duplicateAndEditCommand = (cmd: Command): void => {
    const copy = duplicateCommand(cmd, t("contextMenu.duplicatePrefix"));
    setCommandEditorDirty(false);
    setCommandEditorTarget({ mode: "edit", commandId: copy.id });
    setView("command-editor");
  };
  const requestDeleteCommand = (id: string): void => {
    const target = commands.find((c) => c.id === id);
    if (target === undefined) return;
    setCommandBlockers(checkCommandBlockers(id, workflows, schedules));
    setPendingCommand(target);
  };
  const confirmDeleteCommand = (): void => {
    if (pendingCommand === null) return;
    deleteCommandWithHistory(pendingCommand.id);
    setPendingCommand(null);
    setCommandBlockers([]);
  };

  // --- Workflows ----------------------------------------------------------
  const editWorkflow = (workflow: Workflow): void => {
    setEditorWorkflowId(workflow.id);
    setView("editor");
  };
  const requestDeleteWorkflow = (id: string): void => {
    const target = workflows.find((w) => w.id === id);
    if (target === undefined) return;
    setWorkflowBlockers(checkWorkflowBlockers(id, schedules));
    setPendingWorkflow(target);
  };
  const confirmDeleteWorkflow = (): void => {
    if (pendingWorkflow === null) return;
    deleteWorkflowWithHistory(pendingWorkflow.id);
    setPendingWorkflow(null);
    setWorkflowBlockers([]);
  };

  // --- Schedules ----------------------------------------------------------
  const editSchedule = (schedule: Schedule): void => {
    setScheduleEditorTarget({ mode: "edit", scheduleId: schedule.id });
    setView("scheduler-editor");
  };
  const runSchedule = (schedule: Schedule): void => {
    void runScheduleNow(schedule.id);
  };
  const toggleSchedule = (schedule: Schedule): void => {
    void setScheduleEnabled(schedule.id, !schedule.enabled);
  };
  const confirmDeleteSchedule = (): void => {
    if (pendingSchedule === null) return;
    void deleteSchedule(pendingSchedule.id);
    setPendingSchedule(null);
  };

  // --- Mini-apps ----------------------------------------------------------
  const editMiniApp = (miniapp: MiniApp): void => {
    setMiniappEditorId(miniapp.id);
    setView("miniapp-editor");
  };
  const runMiniApp = (miniapp: MiniApp): void => {
    // Skip an already-running window (it would just focus), mirror the tab.
    if (useMiniAppWindowStore.getState().runningIds.has(miniapp.id)) return;
    openMiniAppWindow(miniapp.id).catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      Message.error(
        t("miniapps.windowOpenFailed", { defaultValue: message, message }),
      );
    });
  };
  const confirmDeleteMiniApp = (): void => {
    if (pendingMiniApp === null) return;
    deleteMiniAppWithHistory(pendingMiniApp.id);
    setPendingMiniApp(null);
  };

  /** One entity-type subsection heading + card grid inside a bucket body. */
  const renderSlice = (
    title: string,
    items: ReactElement[],
  ): ReactElement => (
    <div key={title}>
      <p className="list-group__subsection-title">
        {title}
        <span className="list-group__count">{items.length}</span>
      </p>
      <div className="command-list">{items}</div>
    </div>
  );

  const renderBucketBody = (bucket: CategoryBucket): ReactElement => (
    <>
      {bucket.commands.length > 0
        ? renderSlice(
            t("workflow.tabs.commands"),
            bucket.commands.map((cmd) => (
              <CommandCard
                key={cmd.id}
                cmd={cmd}
                isFavorite={commandFavorites.includes(cmd.id)}
                onToggleFavorite={toggleCommandFavorite}
                onDelete={requestDeleteCommand}
                onEdit={editCommand}
                onView={setViewCommand}
                onDuplicate={duplicateAndEditCommand}
                hideCategory
              />
            )),
          )
        : null}
      {bucket.workflows.length > 0
        ? renderSlice(
            t("workflow.tabs.workflows"),
            bucket.workflows.map((wf) => (
              <WorkflowCard
                key={wf.id}
                workflow={wf}
                onToggleFavorite={toggleWorkflowFavorite}
                onDelete={requestDeleteWorkflow}
                onEdit={editWorkflow}
                onView={setViewWorkflow}
                hideCategory
              />
            )),
          )
        : null}
      {bucket.schedules.length > 0
        ? renderSlice(
            t("workflow.tabs.schedules"),
            bucket.schedules.map((schedule) => (
              <ScheduleCard
                key={schedule.id}
                schedule={schedule}
                onView={setViewSchedule}
                onRun={runSchedule}
                onToggle={toggleSchedule}
                onEdit={editSchedule}
                onDelete={setPendingSchedule}
                hideCategory
              />
            )),
          )
        : null}
      {bucket.miniapps.length > 0
        ? renderSlice(
            t("workflow.tabs.miniapps"),
            bucket.miniapps.map((miniapp) => (
              <MiniAppCard
                key={miniapp.id}
                miniapp={miniapp}
                onToggleFavorite={toggleMiniAppFavorite}
                onDelete={setPendingMiniApp}
                onEdit={editMiniApp}
                onRun={runMiniApp}
                hideCategory
              />
            )),
          )
        : null}
    </>
  );

  return (
    <>
      <div className="library-toolbar">
        <input
          className="input"
          type="search"
          placeholder={t("library.searchPlaceholder")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {allTags.length > 0 ? (
        <div
          className="library-filter-tags"
          role="group"
          aria-label={t("library.filterByTag")}
        >
          {allTags.map((tag) => (
            <button
              key={tag}
              type="button"
              className={`tag-chip tag-chip--filter${
                effectiveTags.includes(tag) ? " is-active" : ""
              }`}
              aria-pressed={effectiveTags.includes(tag)}
              onClick={() => toggleTag(tag)}
            >
              {tag}
            </button>
          ))}
          {/* Always mounted (visibility-hidden while inactive) so its
              appearance never reflows the chips. */}
          <button
            type="button"
            className={`btn btn--ghost library-filter-clear${
              filtersActive ? "" : " is-hidden"
            }`}
            onClick={clearFilters}
            tabIndex={filtersActive ? 0 : -1}
            aria-hidden={!filtersActive}
          >
            {t("library.clearFilters")}
          </button>
        </div>
      ) : null}

      {totalEntities === 0 ? (
        <div className="empty-state">
          <p>{t("library.categoriesEmpty")}</p>
        </div>
      ) : visibleCount === 0 ? (
        <div className="empty-state">{t("library.noResults")}</div>
      ) : (
        buckets.map((bucket) =>
          // A specific category filter already names the bucket in the header
          // dropdown — an accordion header repeating that label is noise.
          // Render the bucket's content directly, without the collapsible
          // section. Full accordions only exist in "all categories" mode.
          categoryFilter === "" ? (
            <CategoryGroupSection<CategoryBucket>
              key={bucket.key}
              group={{ key: bucket.key, label: bucket.label, items: [] }}
              count={
                bucket.commands.length +
                bucket.workflows.length +
                bucket.schedules.length +
                bucket.miniapps.length
              }
              isOpen={!collapsedGroups.has(bucket.key)}
              onToggleOpen={toggleGroupOpen}
              listClassName="command-list"
              renderItem={() => <></>}
              renderBody={() => renderBucketBody(bucket)}
            />
          ) : (
            <Fragment key={bucket.key}>{renderBucketBody(bucket)}</Fragment>
          ),
        )
      )}

      {/* --- Staged-delete dialogs (commands/workflows get blocker gates) --- */}
      {pendingCommand !== null && commandBlockers.length > 0 ? (
        <BlockedDeleteDialog
          objectName={getCommandName(pendingCommand, t)}
          blockers={commandBlockers}
          onClose={() => {
            setPendingCommand(null);
            setCommandBlockers([]);
          }}
        />
      ) : (
        <ConfirmDialog
          open={pendingCommand !== null}
          title={t("library.deleteConfirmTitle")}
          message={t("library.deleteConfirm", {
            name:
              pendingCommand !== null ? getCommandName(pendingCommand, t) : "",
          })}
          confirmLabel={t("common.delete")}
          danger
          onConfirm={confirmDeleteCommand}
          onCancel={() => setPendingCommand(null)}
        />
      )}

      {pendingWorkflow !== null && workflowBlockers.length > 0 ? (
        <BlockedDeleteDialog
          objectName={pendingWorkflow.name}
          blockers={workflowBlockers}
          onClose={() => {
            setPendingWorkflow(null);
            setWorkflowBlockers([]);
          }}
        />
      ) : (
        <ConfirmDialog
          open={pendingWorkflow !== null}
          title={t("workflow.deleteConfirmTitle")}
          message={t("workflow.deleteConfirm", {
            name: pendingWorkflow?.name ?? "",
          })}
          confirmLabel={t("common.delete")}
          danger
          onConfirm={confirmDeleteWorkflow}
          onCancel={() => setPendingWorkflow(null)}
        />
      )}

      <ConfirmDialog
        open={pendingSchedule !== null}
        title={t("scheduler.deleteConfirmTitle")}
        message={t("scheduler.deleteConfirm", {
          name: pendingSchedule?.name ?? "",
        })}
        confirmLabel={t("common.delete")}
        danger
        onConfirm={confirmDeleteSchedule}
        onCancel={() => setPendingSchedule(null)}
      />

      <ConfirmDialog
        open={pendingMiniApp !== null}
        title={t("miniapps.deleteConfirmTitle")}
        message={t("miniapps.deleteConfirm", {
          name: pendingMiniApp !== null ? getMiniAppName(pendingMiniApp, t) : "",
        })}
        confirmLabel={t("common.delete")}
        danger
        onConfirm={confirmDeleteMiniApp}
        onCancel={() => setPendingMiniApp(null)}
      />

      {/* --- Read-only view modals --- */}
      <CommandView
        command={viewCommand}
        onClose={() => setViewCommand(null)}
        onEdit={(cmd) => {
          setViewCommand(null);
          editCommand(cmd);
        }}
        onRun={(cmd) => {
          setViewCommand(null);
          void triggerCommandRun(cmd);
        }}
        onDelete={(cmd) => {
          setViewCommand(null);
          requestDeleteCommand(cmd.id);
        }}
      />

      <WorkflowView
        workflow={viewWorkflow}
        onClose={() => setViewWorkflow(null)}
        onEdit={(wf) => {
          setViewWorkflow(null);
          editWorkflow(wf);
        }}
        onRun={(wf) => {
          setViewWorkflow(null);
          void triggerWorkflowRun(wf);
        }}
        onDelete={(wf) => {
          setViewWorkflow(null);
          requestDeleteWorkflow(wf.id);
        }}
      />

      <ScheduleView
        schedule={viewSchedule}
        onClose={() => setViewSchedule(null)}
        onEdit={(schedule) => {
          setViewSchedule(null);
          editSchedule(schedule);
        }}
        onRun={(schedule) => {
          setViewSchedule(null);
          runSchedule(schedule);
        }}
        onDelete={(schedule) => {
          setViewSchedule(null);
          setPendingSchedule(schedule);
        }}
      />
    </>
  );
}
