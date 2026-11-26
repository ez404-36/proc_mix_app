import { useEffect, useMemo, useState } from "react";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { Message } from "@arco-design/web-react";
import {
  deleteCommand as deleteCommandWithHistory,
  duplicateCommand,
} from "../../services/commandActions";
import { deleteWorkflow as deleteWorkflowWithHistory } from "../../services/workflowActions";
import {
  createMiniApp,
  deleteMiniApp as deleteMiniAppWithHistory,
} from "../../services/miniappActions";
import {
  listOpenMiniAppWindows,
  openMiniAppWindow,
} from "../../services/miniappWindow";
import { useCommandStore } from "../../stores/commandStore";
import { useMiniAppStore } from "../../stores/miniappStore";
import type { NewMiniAppInput } from "../../stores/miniappStore";
import { useMiniAppWindowStore } from "../../stores/miniappWindowStore";
import { buildMiniAppSeedsForPlatform } from "../../stores/miniappSeeds";
import { useScheduleStore } from "../../stores/scheduleStore";
import { useUIStore } from "../../stores/uiStore";
import { useWorkflowStore } from "../../stores/workflowStore";
import type {
  Command,
  CommandSortKey,
  LibraryTab,
  MiniApp,
  MiniAppSortKey,
  Workflow,
  WorkflowSortKey,
} from "../../types";
import type { Platform } from "../../types/platform";
import { getPlatform } from "../../utils/platform";
import { getCommandName } from "../../utils/commandLabels";
import { getMiniAppName } from "../../utils/miniappLabels";
import {
  collectCategories,
  collectCategoriesFrom,
  collectTags,
  collectTagsFrom,
  filterCommands,
  globalCommands,
} from "../../utils/commandFilters";
import { filterEntities } from "../../utils/libraryFilters";
import { groupEntitiesByCategory } from "../../utils/groupByCategory";
import { matchesWorkflowQuery } from "../../utils/workflowFilters";
import { matchesMiniAppQuery } from "../../utils/miniappFilters";
import { sortCommands, sortMiniApps, sortWorkflows } from "../../utils/sortLists";
import { paginate } from "../../utils/paginate";
import { triggerCommandRun } from "../../services/commandRunner";
import { triggerWorkflowRun } from "../../services/workflowRunner";
import { BlockedDeleteDialog } from "../BlockedDeleteDialog/BlockedDeleteDialog";
import { CommandView } from "../CommandView";
import { WorkflowView } from "../WorkflowView";
import { ConfirmDialog } from "../ConfirmDialog";
import { MiniAppTemplateDialog } from "../MiniAppTemplateDialog";
import {
  checkCommandBlockers,
  checkWorkflowBlockers,
} from "../../utils/usageCheck";
import type { DeleteBlocker } from "../../utils/usageCheck";
import { useLibraryFilters } from "../../hooks/useLibraryFilters";
import { ALL_CATEGORIES, LibraryFilterBar } from "./LibraryFilterBar";
import { CategoryGroupSection } from "./CategoryGroupSection";
import { CommandCard, MiniAppCard, WorkflowCard } from "./LibraryCards";
import { LibraryByCategory } from "./LibraryByCategory";
import {
  UNCATEGORIZED_FILTER,
  libraryCategoryFilterOptions,
} from "./libraryCategoryFilter";
import { Dropdown } from "../Dropdown";
import type { SortOption } from "../ListControls/ListControls";
import { Pagination } from "../Pagination/Pagination";
import { HelpTooltip } from "../HelpTooltip";
import { SchedulerTab } from "../Scheduler";
import { CopyIcon, FavoriteIcon, PlusIcon, RunIcon, SpinnerIcon } from "../icons";

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString();
}

interface CommandTableProps {
  commands: ReadonlyArray<Command>;
  favorites: ReadonlyArray<string>;
  onRun: (cmd: Command) => void;
  onView: (cmd: Command) => void;
}

/** Tabular layout for commands (table view mode). */
function CommandTable({
  commands,
  favorites,
  onRun,
  onView,
}: CommandTableProps): ReactElement {
  const { t } = useTranslation();
  return (
    <div className="table" role="table" aria-label={t("library.title")}>
      <div
        className="table__row table__head"
        role="row"
        style={{ gridTemplateColumns: COMMAND_TABLE_COLUMNS }}
      >
        <span className="table__cell" role="columnheader" aria-hidden="true" />
        <span className="table__cell" role="columnheader">
          {t("listView.sortByName")}
        </span>
        <span className="table__cell" role="columnheader">
          {t("listView.columnCategory")}
        </span>
        <span className="table__cell" role="columnheader">
          {t("listView.sortByCreatedAt")}
        </span>
      </div>
      {commands.map((cmd) => {
        const isFavorite = favorites.includes(cmd.id);
        return (
          <div
            key={cmd.id}
            className="table__row table__row--body table__row--clickable"
            role="row"
            onClick={() => onView(cmd)}
            style={{ gridTemplateColumns: COMMAND_TABLE_COLUMNS }}
          >
            <span className="table__cell table__cell--actions" role="cell">
              <button
                type="button"
                className="btn btn--run btn--icon"
                onClick={(e) => {
                  e.stopPropagation();
                  onRun(cmd);
                }}
                aria-label={t("common.run")}
                title={t("common.run")}
              >
                <RunIcon />
              </button>
            </span>
            <span className="table__cell" role="cell">
              {isFavorite ? (
                <span className="favorite-indicator">
                  <FavoriteIcon filled />
                </span>
              ) : null}
              {getCommandName(cmd, t)}
            </span>
            <span className="table__cell table__cell--muted" role="cell">
              {cmd.categoryId !== undefined && cmd.categoryId.trim() !== ""
                ? cmd.categoryId
                : t("listView.uncategorized")}
            </span>
            <span className="table__cell table__cell--muted" role="cell">
              {formatDate(cmd.createdAt)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** Grid template (column widths) for the command table rows. */
const COMMAND_TABLE_COLUMNS = "auto minmax(0, 2fr) 1fr 1fr";

function CommandsTab(): ReactElement {
  const { t } = useTranslation();
  const allCommands = useCommandStore((s) => s.commands);
  // The global Library never shows workflow-private `local` commands — they
  // are visible only inside their owning workflow's editor. Filter them out
  // once at the top so the list, search, tag/category options, and delete
  // blocker checks all operate on the global subset.
  const commands = useMemo(() => globalCommands(allCommands), [allCommands]);
  const favorites = useCommandStore((s) => s.favorites);
  const toggleFavorite = useCommandStore((s) => s.toggleFavorite);
  // History-aware delete: routes through the `commandActions` wrapper
  // so a `commandDeleted` event is logged for the History view's
  // restore flow. Never call `useCommandStore.getState().deleteCommand`
  // directly from UI code — see services/commandActions.ts.
  const deleteCommand = deleteCommandWithHistory;
  const setView = useUIStore((s) => s.setView);
  const setCommandEditorTarget = useUIStore((s) => s.setCommandEditorTarget);
  const setCommandEditorDirty = useUIStore((s) => s.setCommandEditorDirty);
  const view = useUIStore((s) => s.commandsView);
  const updateView = useUIStore((s) => s.updateCommandsView);
  const workflows = useWorkflowStore((s) => s.workflows);
  const schedules = useScheduleStore((s) => s.schedules);
  const { query, setQuery, activeTags, setActiveTags, category, setCategory } =
    useLibraryFilters("commands");
  // Transient table page (1-based); reset to 1 whenever the result set or
  // ordering changes. Not persisted — only the view preference and the
  // query/tags/category filters (via `useLibraryFilters`) are.
  const [page, setPage] = useState<number>(1);
  // Which category sections are collapsed in grouped mode (by category key,
  // "" = uncategorized). Default-open: a key is collapsed only when present.
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(
    () => new Set(),
  );
  // The command staged for deletion (awaiting confirmation), or null.
  const [pendingDelete, setPendingDelete] = useState<Command | null>(null);
  // Blockers preventing the staged delete (non-empty = show blocked dialog).
  const [deleteBlockers, setDeleteBlockers] = useState<DeleteBlocker[]>([]);
  // The command shown in the read-only view modal (double-click), or null.
  const [viewCommand, setViewCommand] = useState<Command | null>(null);

  // Option sets derived from the current commands — categories are modeled
  // inline (no separate entity), so the universe of tags/categories is
  // simply what the commands already use.
  const allTags = useMemo(() => collectTags(commands), [commands]);
  const allCategories = useMemo(() => collectCategories(commands), [commands]);

  // Drop any selected tag/category that no longer exists (e.g. after an
  // edit removed the last command using it) so a stale filter can't hide
  // everything with no way to clear it from the visible chips.
  const effectiveTags = useMemo(
    () => activeTags.filter((tag) => allTags.includes(tag)),
    [activeTags, allTags],
  );
  const effectiveCategory =
    category !== ALL_CATEGORIES && allCategories.includes(category)
      ? category
      : ALL_CATEGORIES;

  const filtered = useMemo(
    () =>
      filterCommands(
        commands,
        {
          query,
          tags: effectiveTags,
          category:
            effectiveCategory === ALL_CATEGORIES
              ? undefined
              : effectiveCategory,
        },
        t,
      ),
    [commands, query, effectiveTags, effectiveCategory, t],
  );

  const sortOptions: ReadonlyArray<SortOption<CommandSortKey>> = useMemo(
    () => [
      { key: "createdAt", dir: "desc", label: t("listView.sortNewestFirst") },
      { key: "createdAt", dir: "asc", label: t("listView.sortOldestFirst") },
      { key: "name", dir: "asc", label: t("listView.sortNameAsc") },
      { key: "name", dir: "desc", label: t("listView.sortNameDesc") },
    ],
    [t],
  );

  // Filtered + sorted list (flat). Name sort uses the localized label so the
  // order matches what the card/table shows.
  const sorted = useMemo(
    () =>
      sortCommands(filtered, { key: view.sortKey, dir: view.sortDir }, (cmd) =>
        getCommandName(cmd, t),
      ),
    [filtered, view.sortKey, view.sortDir, t],
  );

  // Category groups (grouped mode only). Each group is internally sorted.
  const groups = useMemo(
    () =>
      view.grouped
        ? groupEntitiesByCategory(
            filtered,
            (items) =>
              sortCommands(items, { key: view.sortKey, dir: view.sortDir }, (cmd) =>
                getCommandName(cmd, t),
              ),
            t("listView.uncategorized"),
          )
        : [],
    [filtered, view.grouped, view.sortKey, view.sortDir, t],
  );

  // Table page slice (table mode, ungrouped only). `paginate` clamps the page
  // so a stale page self-corrects after filtering shrinks the list.
  const pageResult = useMemo(
    () => paginate(sorted, page, view.pageSize),
    [sorted, page, view.pageSize],
  );

  const toggleGroupOpen = (key: string): void => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const filtersActive =
    query.trim() !== "" ||
    effectiveTags.length > 0 ||
    effectiveCategory !== ALL_CATEGORIES;

  const toggleTag = (tag: string): void => {
    setActiveTags((prev) =>
      prev.includes(tag) ? prev.filter((t2) => t2 !== tag) : [...prev, tag],
    );
  };

  const clearFilters = (): void => {
    setQuery("");
    setActiveTags([]);
    setCategory(ALL_CATEGORIES);
  };

  // Open the full-screen command editor view. We reset the editor's dirty
  // flag up front so a stale "dirty" from a previous session can't block
  // the very first navigation, then set the target and switch views.
  const handleEdit = (cmd: Command): void => {
    setCommandEditorDirty(false);
    setCommandEditorTarget({ mode: "edit", commandId: cmd.id });
    setView("command-editor");
  };

  const handleView = (cmd: Command): void => {
    setViewCommand(cmd);
  };

  // Duplicate a command (context-menu "Create copy"): persist a copy with a
  // localized name prefix, then open the new copy's editor so the user lands
  // straight in it — mirrors `handleEdit`'s navigation.
  const handleDuplicate = (cmd: Command): void => {
    const copy = duplicateCommand(cmd, t("contextMenu.duplicatePrefix"));
    setCommandEditorDirty(false);
    setCommandEditorTarget({ mode: "edit", commandId: copy.id });
    setView("command-editor");
  };

  // Stage a delete: check for dependent workflows/schedules first. If any
  // exist, show the BlockedDeleteDialog instead of the confirm dialog.
  const requestDelete = (id: string): void => {
    const target = commands.find((c) => c.id === id);
    if (target === undefined) return;
    const blockers = checkCommandBlockers(id, workflows, schedules);
    if (blockers.length > 0) {
      setDeleteBlockers(blockers);
      setPendingDelete(target);
    } else {
      setDeleteBlockers([]);
      setPendingDelete(target);
    }
  };

  const confirmDelete = (): void => {
    if (pendingDelete === null) return;
    deleteCommand(pendingDelete.id);
    setPendingDelete(null);
    setDeleteBlockers([]);
  };

  const showTable = view.mode === "table" && !view.grouped;
  const compact = view.mode === "compact";

  return (
    <>
      <LibraryFilterBar
        query={query}
        onQueryChange={(value) => {
          setQuery(value);
          setPage(1);
        }}
        searchPlaceholder={t("library.searchPlaceholder")}
        categories={allCategories}
        category={effectiveCategory}
        onCategoryChange={(value) => {
          setCategory(value);
          setPage(1);
        }}
        tags={allTags}
        activeTags={effectiveTags}
        onToggleTag={toggleTag}
        filtersActive={filtersActive}
        onClearFilters={clearFilters}
        sortOptions={sortOptions}
        sortKey={view.sortKey}
        sortDir={view.sortDir}
        onSortChange={(key, dir) => {
          updateView({ sortKey: key, sortDir: dir });
          setPage(1);
        }}
        mode={view.mode}
        onModeChange={(mode) => {
          // Grouping is supported in both tile layouts (tiles / compact) but
          // not in the table view. Switching to table therefore turns
          // grouping off; switching between tile layouts keeps it.
          updateView(mode === "table" ? { mode, grouped: false } : { mode });
        }}
        grouped={view.grouped}
        onGroupedChange={(grouped) => {
          // Grouping renders as tiles; if the user enables it while in table
          // mode, fall back to the expanded tile layout. A compact tile mode
          // is preserved (grouped compact tiles are valid).
          const nextMode =
            grouped && view.mode === "table" ? "tiles" : view.mode;
          updateView({ grouped, mode: nextMode });
          setPage(1);
        }}
      />

      {filtered.length === 0 ? (
        <div className="empty-state">
          {commands.length === 0
            ? t("library.noCommands")
            : t("library.noResults")}
        </div>
      ) : view.grouped ? (
        groups.map((group) => (
          <CategoryGroupSection
            key={group.key}
            group={group}
            isOpen={!collapsedGroups.has(group.key)}
            onToggleOpen={toggleGroupOpen}
            listClassName={`command-list${compact ? " command-list--compact" : ""}`}
            renderItem={(cmd) => (
              <CommandCard
                key={cmd.id}
                cmd={cmd}
                isFavorite={favorites.includes(cmd.id)}
                onToggleFavorite={toggleFavorite}
                onDelete={requestDelete}
                onEdit={handleEdit}
                onView={handleView}
                onDuplicate={handleDuplicate}
                compact={compact}
                hideCategory
              />
            )}
          />
        ))
      ) : showTable ? (
        <>
          <CommandTable
            commands={pageResult.pageItems}
            favorites={favorites}
            onRun={(cmd) => void triggerCommandRun(cmd)}
            onView={handleView}
          />
          <Pagination
            page={pageResult.page}
            totalPages={pageResult.totalPages}
            pageSize={view.pageSize}
            onPageChange={setPage}
            onPageSizeChange={(size) => {
              updateView({ pageSize: size });
              setPage(1);
            }}
          />
        </>
      ) : (
        <div className={`command-list${compact ? " command-list--compact" : ""}`}>
          {sorted.map((cmd) => (
            <CommandCard
              key={cmd.id}
              cmd={cmd}
              isFavorite={favorites.includes(cmd.id)}
              onToggleFavorite={toggleFavorite}
              onDelete={requestDelete}
              onEdit={handleEdit}
              onView={handleView}
              onDuplicate={handleDuplicate}
              compact={compact}
            />
          ))}
        </div>
      )}

      {pendingDelete !== null && deleteBlockers.length > 0 ? (
        <BlockedDeleteDialog
          objectName={getCommandName(pendingDelete, t)}
          blockers={deleteBlockers}
          onClose={() => {
            setPendingDelete(null);
            setDeleteBlockers([]);
          }}
        />
      ) : (
        <ConfirmDialog
          open={pendingDelete !== null}
          title={t("library.deleteConfirmTitle")}
          message={t("library.deleteConfirm", {
            name: pendingDelete !== null ? getCommandName(pendingDelete, t) : "",
          })}
          confirmLabel={t("common.delete")}
          danger
          onConfirm={confirmDelete}
          onCancel={() => setPendingDelete(null)}
        />
      )}

      <CommandView
        command={viewCommand}
        onClose={() => setViewCommand(null)}
        onEdit={(cmd) => {
          setViewCommand(null);
          handleEdit(cmd);
        }}
        onRun={(cmd) => {
          setViewCommand(null);
          void triggerCommandRun(cmd);
        }}
        onDelete={(cmd) => {
          setViewCommand(null);
          requestDelete(cmd.id);
        }}
      />
    </>
  );
}

/** Grid template (column widths) for the workflow table rows. */
const WORKFLOW_TABLE_COLUMNS = "auto minmax(0, 2fr) 1fr 1fr";

interface WorkflowTableProps {
  workflows: ReadonlyArray<Workflow>;
  onRun: (workflow: Workflow) => void;
  onView: (workflow: Workflow) => void;
}

/** Tabular layout for workflows (table view mode). */
function WorkflowTable({
  workflows,
  onRun,
  onView,
}: WorkflowTableProps): ReactElement {
  const { t } = useTranslation();
  return (
    <div
      className="table"
      role="table"
      aria-label={t("workflow.tabs.workflows")}
    >
      <div
        className="table__row table__head"
        role="row"
        style={{ gridTemplateColumns: WORKFLOW_TABLE_COLUMNS }}
      >
        <span className="table__cell" role="columnheader" aria-hidden="true" />
        <span className="table__cell" role="columnheader">
          {t("listView.sortByName")}
        </span>
        <span className="table__cell" role="columnheader">
          {t("listView.columnCategory")}
        </span>
        <span className="table__cell" role="columnheader">
          {t("listView.sortByCreatedAt")}
        </span>
      </div>
      {workflows.map((workflow) => (
        <div
          key={workflow.id}
          className="table__row table__row--body table__row--clickable"
          role="row"
          onClick={() => onView(workflow)}
          style={{ gridTemplateColumns: WORKFLOW_TABLE_COLUMNS }}
        >
          <span className="table__cell table__cell--actions" role="cell">
            <button
              type="button"
              className="btn btn--run btn--icon"
              onClick={(e) => {
                e.stopPropagation();
                onRun(workflow);
              }}
              aria-label={t("workflow.run")}
              title={t("workflow.run")}
            >
              <RunIcon />
            </button>
          </span>
          <span className="table__cell" role="cell">
            {workflow.favorite ? (
              <span className="favorite-indicator">
                <FavoriteIcon filled />
              </span>
            ) : null}
            {workflow.name}
          </span>
          <span className="table__cell table__cell--muted" role="cell">
            {workflow.categoryId !== undefined && workflow.categoryId.trim() !== ""
              ? workflow.categoryId
              : t("listView.uncategorized")}
          </span>
          <span className="table__cell table__cell--muted" role="cell">
            {formatDate(workflow.createdAt)}
          </span>
        </div>
      ))}
    </div>
  );
}

function WorkflowsTab(): ReactElement {
  const { t } = useTranslation();
  const workflows = useWorkflowStore((s) => s.workflows);
  const toggleFavorite = useWorkflowStore((s) => s.toggleFavorite);
  const setView = useUIStore((s) => s.setView);
  const workflowView = useUIStore((s) => s.workflowsView);
  const updateWorkflowView = useUIStore((s) => s.updateWorkflowsView);
  const setEditorWorkflowId = useUIStore((s) => s.setEditorWorkflowId);
  // History-aware delete: routes through `workflowActions` so a
  // `workflowDeleted` event is logged for the History view's restore
  // flow — same contract as commands.
  const deleteWorkflow = deleteWorkflowWithHistory;
  const schedules = useScheduleStore((s) => s.schedules);
  const { query, setQuery, activeTags, setActiveTags, category, setCategory } =
    useLibraryFilters("workflows");
  // Transient table page (1-based); reset on filter/sort/page-size changes.
  const [page, setPage] = useState<number>(1);
  // Which category sections are collapsed in grouped mode (by category key,
  // "" = uncategorized). Default-open: a key is collapsed only when present.
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(
    () => new Set(),
  );
  // The workflow currently shown in the read-only view modal (double-click),
  // or null when closed. Editing starts from that modal's Edit button.
  const [viewWorkflow, setViewWorkflow] = useState<Workflow | null>(null);
  // The workflow staged for deletion (awaiting confirmation), or null.
  const [pendingDelete, setPendingDelete] = useState<Workflow | null>(null);
  // Blockers preventing the staged delete (non-empty = show blocked dialog).
  const [deleteBlockers, setDeleteBlockers] = useState<DeleteBlocker[]>([]);

  // Option sets derived from the current workflows — categories/tags are
  // modeled inline (no separate entity), mirroring the Commands tab.
  const allTags = useMemo(() => collectTagsFrom(workflows), [workflows]);
  const allCategories = useMemo(
    () => collectCategoriesFrom(workflows),
    [workflows],
  );

  // Drop any selected tag/category that no longer exists so a stale filter
  // can't hide everything with no way to clear it from the visible chips.
  const effectiveTags = useMemo(
    () => activeTags.filter((tag) => allTags.includes(tag)),
    [activeTags, allTags],
  );
  const effectiveCategory =
    category !== ALL_CATEGORIES && allCategories.includes(category)
      ? category
      : ALL_CATEGORIES;

  const filtered = useMemo(
    () =>
      filterEntities(
        workflows,
        {
          query,
          tags: effectiveTags,
          category:
            effectiveCategory === ALL_CATEGORIES
              ? undefined
              : effectiveCategory,
        },
        matchesWorkflowQuery,
      ),
    [workflows, query, effectiveTags, effectiveCategory],
  );

  const sortOptions: ReadonlyArray<SortOption<WorkflowSortKey>> = useMemo(
    () => [
      { key: "createdAt", dir: "desc", label: t("listView.sortNewestFirst") },
      { key: "createdAt", dir: "asc", label: t("listView.sortOldestFirst") },
      { key: "name", dir: "asc", label: t("listView.sortNameAsc") },
      { key: "name", dir: "desc", label: t("listView.sortNameDesc") },
    ],
    [t],
  );

  const sorted = useMemo(
    () =>
      sortWorkflows(filtered, {
        key: workflowView.sortKey,
        dir: workflowView.sortDir,
      }),
    [filtered, workflowView.sortKey, workflowView.sortDir],
  );

  // Category groups (grouped mode only). Each group is internally sorted.
  const groups = useMemo(
    () =>
      workflowView.grouped
        ? groupEntitiesByCategory(
            filtered,
            (items) =>
              sortWorkflows(items, {
                key: workflowView.sortKey,
                dir: workflowView.sortDir,
              }),
            t("listView.uncategorized"),
          )
        : [],
    [filtered, workflowView.grouped, workflowView.sortKey, workflowView.sortDir, t],
  );

  const pageResult = useMemo(
    () => paginate(sorted, page, workflowView.pageSize),
    [sorted, page, workflowView.pageSize],
  );

  const toggleGroupOpen = (key: string): void => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const filtersActive =
    query.trim() !== "" ||
    effectiveTags.length > 0 ||
    effectiveCategory !== ALL_CATEGORIES;

  const toggleTag = (tag: string): void => {
    setActiveTags((prev) =>
      prev.includes(tag) ? prev.filter((t2) => t2 !== tag) : [...prev, tag],
    );
  };

  const clearFilters = (): void => {
    setQuery("");
    setActiveTags([]);
    setCategory(ALL_CATEGORIES);
  };

  const showTable = workflowView.mode === "table" && !workflowView.grouped;
  const compact = workflowView.mode === "compact";

  const openEditor = (workflowId: string | null): void => {
    setEditorWorkflowId(workflowId);
    setView("editor");
  };

  const handleEdit = (workflow: Workflow): void => {
    openEditor(workflow.id);
  };

  const handleView = (workflow: Workflow): void => {
    setViewWorkflow(workflow);
  };

  // Stage a delete: check for dependent schedules first. If any exist, show
  // the BlockedDeleteDialog instead of the confirm dialog.
  const requestDelete = (id: string): void => {
    const target = workflows.find((w) => w.id === id);
    if (target === undefined) return;
    const blockers = checkWorkflowBlockers(id, schedules);
    setDeleteBlockers(blockers);
    setPendingDelete(target);
  };

  const confirmDelete = (): void => {
    if (pendingDelete === null) return;
    deleteWorkflow(pendingDelete.id);
    setPendingDelete(null);
    setDeleteBlockers([]);
  };

  return (
    <>
      <LibraryFilterBar
        query={query}
        onQueryChange={(value) => {
          setQuery(value);
          setPage(1);
        }}
        searchPlaceholder={t("library.searchPlaceholder")}
        categories={allCategories}
        category={effectiveCategory}
        onCategoryChange={(value) => {
          setCategory(value);
          setPage(1);
        }}
        tags={allTags}
        activeTags={effectiveTags}
        onToggleTag={toggleTag}
        filtersActive={filtersActive}
        onClearFilters={clearFilters}
        sortOptions={sortOptions}
        sortKey={workflowView.sortKey}
        sortDir={workflowView.sortDir}
        onSortChange={(key, dir) => {
          updateWorkflowView({ sortKey: key, sortDir: dir });
          setPage(1);
        }}
        mode={workflowView.mode}
        onModeChange={(mode) => {
          updateWorkflowView(
            mode === "table" ? { mode, grouped: false } : { mode },
          );
        }}
        grouped={workflowView.grouped}
        onGroupedChange={(grouped) => {
          const nextMode =
            grouped && workflowView.mode === "table" ? "tiles" : workflowView.mode;
          updateWorkflowView({ grouped, mode: nextMode });
          setPage(1);
        }}
      />

      {filtered.length === 0 ? (
        <div className="empty-state">
          {workflows.length === 0
            ? t("workflow.noWorkflows")
            : t("workflow.noResults")}
        </div>
      ) : workflowView.grouped ? (
        groups.map((group) => (
          <CategoryGroupSection
            key={group.key}
            group={group}
            isOpen={!collapsedGroups.has(group.key)}
            onToggleOpen={toggleGroupOpen}
            listClassName={`command-list${compact ? " command-list--compact" : ""}`}
            renderItem={(workflow) => (
              <WorkflowCard
                key={workflow.id}
                workflow={workflow}
                onToggleFavorite={toggleFavorite}
                onDelete={requestDelete}
                onEdit={handleEdit}
                onView={handleView}
                compact={compact}
                hideCategory
              />
            )}
          />
        ))
      ) : showTable ? (
        <>
          <WorkflowTable
            workflows={pageResult.pageItems}
            onRun={(wf) => void triggerWorkflowRun(wf)}
            onView={handleView}
          />
          <Pagination
            page={pageResult.page}
            totalPages={pageResult.totalPages}
            pageSize={workflowView.pageSize}
            onPageChange={setPage}
            onPageSizeChange={(size) => {
              updateWorkflowView({ pageSize: size });
              setPage(1);
            }}
          />
        </>
      ) : (
        <div className={`command-list${compact ? " command-list--compact" : ""}`}>
          {sorted.map((workflow) => (
            <WorkflowCard
              key={workflow.id}
              workflow={workflow}
              onToggleFavorite={toggleFavorite}
              onDelete={requestDelete}
              onEdit={handleEdit}
              onView={handleView}
              compact={compact}
            />
          ))}
        </div>
      )}

      {pendingDelete !== null && deleteBlockers.length > 0 ? (
        <BlockedDeleteDialog
          objectName={pendingDelete.name}
          blockers={deleteBlockers}
          onClose={() => {
            setPendingDelete(null);
            setDeleteBlockers([]);
          }}
        />
      ) : (
        <ConfirmDialog
          open={pendingDelete !== null}
          title={t("workflow.deleteConfirmTitle")}
          message={t("workflow.deleteConfirm", {
            name: pendingDelete?.name ?? "",
          })}
          confirmLabel={t("common.delete")}
          danger
          onConfirm={confirmDelete}
          onCancel={() => setPendingDelete(null)}
        />
      )}

      <WorkflowView
        workflow={viewWorkflow}
        onClose={() => setViewWorkflow(null)}
        onEdit={(wf) => {
          setViewWorkflow(null);
          handleEdit(wf);
        }}
        onRun={(wf) => {
          setViewWorkflow(null);
          void triggerWorkflowRun(wf);
        }}
        onDelete={(wf) => {
          setViewWorkflow(null);
          requestDelete(wf.id);
        }}
      />
    </>
  );
}


/** Grid template (column widths) for the mini-app table rows. */
const MINIAPP_TABLE_COLUMNS = "auto minmax(0, 2fr) 1fr 1fr";

interface MiniAppTableProps {
  miniapps: ReadonlyArray<MiniApp>;
  onRun: (miniapp: MiniApp) => void;
  onEdit: (miniapp: MiniApp) => void;
}

/** Tabular layout for mini-apps (table view mode). */
function MiniAppTable({
  miniapps,
  onRun,
  onEdit,
}: MiniAppTableProps): ReactElement {
  const { t } = useTranslation();
  const runningIds = useMiniAppWindowStore((s) => s.runningIds);
  return (
    <div
      className="table"
      role="table"
      aria-label={t("workflow.tabs.miniapps")}
    >
      <div
        className="table__row table__head"
        role="row"
        style={{ gridTemplateColumns: MINIAPP_TABLE_COLUMNS }}
      >
        <span className="table__cell" role="columnheader" aria-hidden="true" />
        <span className="table__cell" role="columnheader">
          {t("listView.sortByName")}
        </span>
        <span className="table__cell" role="columnheader">
          {t("listView.columnCategory")}
        </span>
        <span className="table__cell" role="columnheader">
          {t("listView.sortByCreatedAt")}
        </span>
      </div>
      {miniapps.map((miniapp) => {
        const isRunning = runningIds.has(miniapp.id);
        return (
          <div
            key={miniapp.id}
            className="table__row table__row--body table__row--clickable"
            role="row"
            onClick={() => onEdit(miniapp)}
            style={{ gridTemplateColumns: MINIAPP_TABLE_COLUMNS }}
          >
            <span className="table__cell table__cell--actions" role="cell">
              <button
                type="button"
                className={`btn btn--run btn--icon${isRunning ? " is-running" : ""}`}
                onClick={(e) => {
                  e.stopPropagation();
                  if (isRunning) return;
                  onRun(miniapp);
                }}
                disabled={isRunning}
                aria-label={isRunning ? t("miniapps.running") : t("miniapps.run")}
                title={isRunning ? t("miniapps.running") : t("miniapps.run")}
              >
                {isRunning ? <SpinnerIcon /> : <RunIcon />}
              </button>
            </span>
            <span className="table__cell" role="cell">
              {miniapp.favorite ? (
                <span className="favorite-indicator">
                  <FavoriteIcon filled />
                </span>
              ) : null}
              {getMiniAppName(miniapp, t)}
            </span>
            <span className="table__cell table__cell--muted" role="cell">
              {miniapp.categoryId !== undefined && miniapp.categoryId.trim() !== ""
                ? miniapp.categoryId
                : t("listView.uncategorized")}
            </span>
            <span className="table__cell table__cell--muted" role="cell">
              {formatDate(miniapp.createdAt)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function MiniAppsTab(): ReactElement {
  const { t } = useTranslation();
  const miniapps = useMiniAppStore((s) => s.miniapps);
  const hydrated = useMiniAppStore((s) => s.hydrated);
  const toggleFavorite = useMiniAppStore((s) => s.toggleFavorite);
  // History-aware delete: routes through the `miniappActions` wrapper so a
  // `miniAppDeleted` event is logged for the History view's restore flow.
  // Never call `useMiniAppStore.getState().deleteMiniApp` directly from UI
  // code — see services/miniappActions.ts.
  const deleteMiniApp = deleteMiniAppWithHistory;
  const setView = useUIStore((s) => s.setView);
  const setMiniappEditorId = useUIStore((s) => s.setMiniappEditorId);
  const miniappsView = useUIStore((s) => s.miniappsView);
  const updateMiniappsView = useUIStore((s) => s.updateMiniappsView);

  const { query, setQuery, activeTags, setActiveTags, category, setCategory } =
    useLibraryFilters("miniapps");
  // Transient table page (1-based); reset on filter/sort/mode changes.
  const [page, setPage] = useState<number>(1);
  // Which category sections are collapsed in grouped mode (by category key,
  // "" = uncategorized). Default-open: a key is collapsed only when present.
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(
    () => new Set(),
  );
  // The mini-app staged for deletion (awaiting confirmation), or null.
  const [pendingDelete, setPendingDelete] = useState<MiniApp | null>(null);

  // Hydrate the store from SQLite the first time the tab mounts. Mirrors the
  // command/workflow stores' bootstrap-hydrate contract, but the mini-app
  // store has no seed step and is hydrated on demand instead — `hydrateFromDb`
  // is idempotent and swallows its own errors (it still flips `hydrated`), so
  // an unguarded call here is safe under React Strict Mode and re-mounts.
  useEffect(() => {
    void useMiniAppStore.getState().hydrateFromDb();
  }, []);

  // Reconcile `miniappWindowStore` against the LIVE window registry every
  // time this tab mounts. The `Opened`/`Closed` event stream
  // (`useMiniAppWindowBridge`, mounted once for the app's lifetime) is
  // normally sufficient, but cannot detect a webview whose renderer process
  // crashed while the native OS window survived (WebView2 on Windows /
  // WebKitGTK on Linux never fire `WindowEvent::Destroyed` in that case —
  // see `platform::miniapp_window::open_miniapp_ids`'s doc comment). This
  // reconciliation corrects any OTHER drift (a missed event, a startup
  // race); it does not itself detect that specific crash scenario. A
  // failed IPC call is swallowed — the event stream is still the primary
  // source of truth, so leaving the store as-is on error is safe.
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

  // Option sets derived from the current mini-apps — categories/tags are
  // modeled inline (no separate entity), mirroring the Commands tab.
  const allTags = useMemo(() => collectTagsFrom(miniapps), [miniapps]);
  const allCategories = useMemo(
    () => collectCategoriesFrom(miniapps),
    [miniapps],
  );

  // Drop any selected tag/category that no longer exists so a stale filter
  // can't hide everything with no way to clear it from the visible chips.
  const effectiveTags = useMemo(
    () => activeTags.filter((tag) => allTags.includes(tag)),
    [activeTags, allTags],
  );
  const effectiveCategory =
    category !== ALL_CATEGORIES && allCategories.includes(category)
      ? category
      : ALL_CATEGORIES;

  const filtered = useMemo(
    () =>
      filterEntities(
        miniapps,
        {
          query,
          tags: effectiveTags,
          category:
            effectiveCategory === ALL_CATEGORIES
              ? undefined
              : effectiveCategory,
        },
        (ma, q) => matchesMiniAppQuery(ma, q, t),
      ),
    [miniapps, query, effectiveTags, effectiveCategory, t],
  );

  const sortOptions: ReadonlyArray<SortOption<MiniAppSortKey>> = useMemo(
    () => [
      { key: "createdAt", dir: "desc", label: t("listView.sortNewestFirst") },
      { key: "createdAt", dir: "asc", label: t("listView.sortOldestFirst") },
      { key: "name", dir: "asc", label: t("listView.sortNameAsc") },
      { key: "name", dir: "desc", label: t("listView.sortNameDesc") },
    ],
    [t],
  );

  const sorted = useMemo(
    () =>
      sortMiniApps(filtered, {
        key: miniappsView.sortKey,
        dir: miniappsView.sortDir,
      }),
    [filtered, miniappsView.sortKey, miniappsView.sortDir],
  );

  // Category groups (grouped mode only). Each group is internally sorted.
  const groups = useMemo(
    () =>
      miniappsView.grouped
        ? groupEntitiesByCategory(
            filtered,
            (items) =>
              sortMiniApps(items, {
                key: miniappsView.sortKey,
                dir: miniappsView.sortDir,
              }),
            t("listView.uncategorized"),
          )
        : [],
    [filtered, miniappsView.grouped, miniappsView.sortKey, miniappsView.sortDir, t],
  );

  const pageResult = useMemo(
    () => paginate(sorted, page, miniappsView.pageSize),
    [sorted, page, miniappsView.pageSize],
  );

  const toggleGroupOpen = (key: string): void => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const filtersActive =
    query.trim() !== "" ||
    effectiveTags.length > 0 ||
    effectiveCategory !== ALL_CATEGORIES;

  const toggleTag = (tag: string): void => {
    setActiveTags((prev) =>
      prev.includes(tag) ? prev.filter((t2) => t2 !== tag) : [...prev, tag],
    );
  };

  const clearFilters = (): void => {
    setQuery("");
    setActiveTags([]);
    setCategory(ALL_CATEGORIES);
  };

  const showTable = miniappsView.mode === "table" && !miniappsView.grouped;
  const compact = miniappsView.mode === "compact";

  const handleCreate = (): void => {
    setMiniappEditorId(null);
    setView("miniapp-editor");
  };

  const handleEdit = (miniapp: MiniApp): void => {
    setMiniappEditorId(miniapp.id);
    setView("miniapp-editor");
  };

  const handleRun = (miniapp: MiniApp): void => {
    // Mini-apps run in their OWN standalone OS window (one per id, any number
    // open at once) rather than as an in-app view — see
    // `services/miniappWindow.ts` / `platform::miniapp_window` (Rust). A
    // window-open failure is surfaced as a toast rather than silently
    // swallowed; the Library itself never navigates anywhere.
    //
    // Skip the IPC call entirely for an already-running mini-app — the
    // Rust side would just focus the existing window (never a duplicate:
    // `miniapp_window::open` checks `get_webview_window` first), but every
    // Run entry point (tile button, context menu, table row) funnels through
    // here, so this single check keeps them all from even attempting a
    // pointless second `open_miniapp_window` round-trip.
    if (useMiniAppWindowStore.getState().runningIds.has(miniapp.id)) return;
    openMiniAppWindow(miniapp.id).catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      Message.error(
        t("miniapps.windowOpenFailed", { defaultValue: message, message }),
      );
    });
  };

  const requestDelete = (miniapp: MiniApp): void => {
    setPendingDelete(miniapp);
  };

  const confirmDelete = (): void => {
    if (pendingDelete === null) return;
    deleteMiniApp(pendingDelete.id);
    setPendingDelete(null);
  };

  return (
    <>
      <LibraryFilterBar
        query={query}
        onQueryChange={(value) => {
          setQuery(value);
          setPage(1);
        }}
        searchPlaceholder={t("library.searchPlaceholder")}
        categories={allCategories}
        category={effectiveCategory}
        onCategoryChange={(value) => {
          setCategory(value);
          setPage(1);
        }}
        tags={allTags}
        activeTags={effectiveTags}
        onToggleTag={toggleTag}
        filtersActive={filtersActive}
        onClearFilters={clearFilters}
        sortOptions={sortOptions}
        sortKey={miniappsView.sortKey}
        sortDir={miniappsView.sortDir}
        onSortChange={(key, dir) => {
          updateMiniappsView({ sortKey: key, sortDir: dir });
          setPage(1);
        }}
        mode={miniappsView.mode}
        onModeChange={(mode) => {
          updateMiniappsView(
            mode === "table" ? { mode, grouped: false } : { mode },
          );
        }}
        grouped={miniappsView.grouped}
        onGroupedChange={(grouped) => {
          const nextMode =
            grouped && miniappsView.mode === "table" ? "tiles" : miniappsView.mode;
          updateMiniappsView({ grouped, mode: nextMode });
          setPage(1);
        }}
      />

      {!hydrated ? (
        <div className="empty-state">{t("common.loading")}</div>
      ) : miniapps.length === 0 ? (
        <div className="empty-state">
          <p>{t("miniapps.empty")}</p>
          <p>{t("miniapps.emptyHint")}</p>
          <div className="miniapps-empty__actions">
            <button type="button" className="btn btn--primary" onClick={handleCreate}>
              <PlusIcon />
              {t("miniapps.createLabel")}
            </button>
          </div>
        </div>
      ) : filtered.length === 0 ? (
        <div className="empty-state">{t("miniapps.noResults")}</div>
      ) : miniappsView.grouped ? (
        groups.map((group) => (
          <CategoryGroupSection
            key={group.key}
            group={group}
            isOpen={!collapsedGroups.has(group.key)}
            onToggleOpen={toggleGroupOpen}
            listClassName={`command-list${compact ? " command-list--compact" : ""}`}
            renderItem={(miniapp) => (
              <MiniAppCard
                key={miniapp.id}
                miniapp={miniapp}
                onToggleFavorite={toggleFavorite}
                onDelete={requestDelete}
                onEdit={handleEdit}
                onRun={handleRun}
                compact={compact}
                hideCategory
              />
            )}
          />
        ))
      ) : showTable ? (
        <>
          <MiniAppTable
            miniapps={pageResult.pageItems}
            onRun={handleRun}
            onEdit={handleEdit}
          />
          <Pagination
            page={pageResult.page}
            totalPages={pageResult.totalPages}
            pageSize={miniappsView.pageSize}
            onPageChange={setPage}
            onPageSizeChange={(size) => {
              updateMiniappsView({ pageSize: size });
              setPage(1);
            }}
          />
        </>
      ) : (
        <div className={`command-list${compact ? " command-list--compact" : ""}`}>
          {sorted.map((miniapp) => (
            <MiniAppCard
              key={miniapp.id}
              miniapp={miniapp}
              onToggleFavorite={toggleFavorite}
              onDelete={requestDelete}
              onEdit={handleEdit}
              onRun={handleRun}
              compact={compact}
            />
          ))}
        </div>
      )}

      <ConfirmDialog
        open={pendingDelete !== null}
        title={t("miniapps.deleteConfirmTitle")}
        message={t("miniapps.deleteConfirm", {
          name: pendingDelete !== null ? getMiniAppName(pendingDelete, t) : "",
        })}
        confirmLabel={t("common.delete")}
        danger
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </>
  );
}

export function Library(): ReactElement {
  const { t } = useTranslation();
  const libraryTab = useUIStore((s) => s.libraryTab);
  const setLibraryTab = useUIStore((s) => s.setLibraryTab);
  const libraryDisplayMode = useUIStore((s) => s.libraryDisplayMode);
  const setLibraryDisplayMode = useUIStore((s) => s.setLibraryDisplayMode);
  const libraryCategoryFilter = useUIStore(
    (s) => s.libraryCategoryFilter,
  );
  const setLibraryCategoryFilter = useUIStore(
    (s) => s.setLibraryCategoryFilter,
  );
  const setView = useUIStore((s) => s.setView);
  const setCommandEditorTarget = useUIStore((s) => s.setCommandEditorTarget);
  const setCommandEditorDirty = useUIStore((s) => s.setCommandEditorDirty);
  const setEditorWorkflowId = useUIStore((s) => s.setEditorWorkflowId);
  const setMiniappEditorId = useUIStore((s) => s.setMiniappEditorId);
  const setScheduleEditorTarget = useUIStore((s) => s.setScheduleEditorTarget);

  // Templates offered by the "From template" dialog, resolved for the host
  // platform on demand (see `handleOpenTemplateDialog`) rather than at app
  // startup — mini-apps have no seed step any more.
  const [templateDialogOpen, setTemplateDialogOpen] = useState<boolean>(false);
  const [templates, setTemplates] = useState<ReadonlyArray<NewMiniAppInput>>(
    [],
  );

  const tabs: ReadonlyArray<{ key: LibraryTab; labelKey: string }> = [
    { key: "commands", labelKey: "workflow.tabs.commands" },
    { key: "workflows", labelKey: "workflow.tabs.workflows" },
    { key: "schedules", labelKey: "workflow.tabs.schedules" },
    { key: "miniapps", labelKey: "workflow.tabs.miniapps" },
  ];

  // The unified by-category view draws from all four entity stores, so the
  // category universe for its header dropdown is the union across them.
  const commands = useCommandStore((s) => s.commands);
  const workflows = useWorkflowStore((s) => s.workflows);
  const schedules = useScheduleStore((s) => s.schedules);
  const miniapps = useMiniAppStore((s) => s.miniapps);
  const allCategories = useMemo(
    () => collectCategoriesFrom(commands, workflows, schedules, miniapps),
    [commands, workflows, schedules, miniapps],
  );
  // Normalize a stale persisted filter (category deleted elsewhere) to "all"
  // — same self-healing contract as the per-tab category filters.
  const effectiveCategoryFilter =
    libraryCategoryFilter === "" ||
    libraryCategoryFilter === UNCATEGORIZED_FILTER ||
    allCategories.includes(libraryCategoryFilter)
      ? libraryCategoryFilter
      : "";

  const handleNewCommand = (): void => {
    setCommandEditorDirty(false);
    setCommandEditorTarget({ mode: "create", commandId: null });
    setView("command-editor");
  };

  const handleNewWorkflow = (): void => {
    setEditorWorkflowId(null);
    setView("editor");
  };

  const handleNewSchedule = (): void => {
    setScheduleEditorTarget({ mode: "create", scheduleId: null });
    setView("scheduler-editor");
  };

  const handleNewMiniApp = (): void => {
    setMiniappEditorId(null);
    setView("miniapp-editor");
  };

  /**
   * Open the "From template" dialog, resolving the host platform to build
   * the offered list (`buildMiniAppSeedsForPlatform` — currently System Info
   * on every platform, plus OpenVPN3 Control Panel on Linux).
   */
  const handleOpenTemplateDialog = (): void => {
    void (async (): Promise<void> => {
      try {
        const detected = await getPlatform();
        const platform: Platform = detected === "unknown" ? "linux" : detected;
        setTemplates(buildMiniAppSeedsForPlatform(platform));
        setTemplateDialogOpen(true);
      } catch (err: unknown) {
        // Platform detection is the only thing that can throw here; surface it
        // rather than leaving the button silently inert.
        const message = err instanceof Error ? err.message : String(err);
        Message.error(t("miniapps.templateFailed", { message }));
      }
    })();
  };

  /**
   * Add the selected template via the normal `createMiniApp` path, so it
   * gets a fresh id/timestamps and is persisted exactly like a user-created
   * mini-app — templates are a starting point, not a special kind.
   */
  const handleSelectTemplate = (template: NewMiniAppInput): void => {
    createMiniApp(template);
    setTemplateDialogOpen(false);
    Message.success(t("miniapps.templateAdded"));
  };

  return (
    <div>
      <header className="view-header">
        <div>
          <h1 className="view-title">{t("library.title")}</h1>
          <p className="view-subtitle">{t("library.subtitle")}</p>
        </div>
        <div className="view-header__actions">
          {libraryDisplayMode === "categories" ? (
            <Dropdown
              value={effectiveCategoryFilter}
              options={libraryCategoryFilterOptions(allCategories, t)}
              onChange={setLibraryCategoryFilter}
              ariaLabel={t("library.filterByCategory")}
            />
          ) : null}
          <div className="view-mode-toggle" role="group">
            <button
              type="button"
              className={`view-mode-toggle__btn${libraryDisplayMode === "lists" ? " is-active" : ""}`}
              onClick={() => setLibraryDisplayMode("lists")}
            >
              {t("library.modeLists")}
            </button>
            <button
              type="button"
              className={`view-mode-toggle__btn${libraryDisplayMode === "categories" ? " is-active" : ""}`}
              onClick={() => setLibraryDisplayMode("categories")}
            >
              {t("library.modeCategories")}
            </button>
          </div>
        </div>
      </header>

      {libraryDisplayMode === "lists" ? (
        <div className="library-tabs-row">
          <div className="library-tabs" role="tablist">
            {tabs.map((tab) => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={libraryTab === tab.key}
                className={`library-tab${libraryTab === tab.key ? " is-active" : ""}`}
                onClick={() => setLibraryTab(tab.key)}
              >
                {t(tab.labelKey)}
              </button>
            ))}
          </div>

          {libraryTab === "commands" ? (
            <button
              type="button"
              className="btn btn--primary"
              onClick={handleNewCommand}
              aria-label={t("library.newCommand")}
              title={t("library.newCommand")}
            >
              <PlusIcon />
              {t("library.newCommandLabel")}
            </button>
          ) : libraryTab === "workflows" ? (
            <button
              type="button"
              className="btn btn--primary"
              onClick={handleNewWorkflow}
              aria-label={t("workflow.new")}
              title={t("workflow.new")}
            >
              <PlusIcon />
              {t("workflow.newLabel")}
            </button>
          ) : libraryTab === "schedules" ? (
            <div className="library-tabs-actions">
              <HelpTooltip
                id="library-schedules-availability-help"
                buttonLabel={t("scheduler.runsWhileOpenHelp")}
                body={t("scheduler.runsWhileOpen")}
                placement="bottom-center"
              />
              <button
                type="button"
                className="btn btn--primary"
                onClick={handleNewSchedule}
                aria-label={t("scheduler.new")}
                title={t("scheduler.new")}
              >
                <PlusIcon />
                {t("scheduler.newLabel")}
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={handleOpenTemplateDialog}
                aria-label={t("miniapps.fromTemplate")}
                title={t("miniapps.fromTemplate")}
              >
                <CopyIcon />
                {t("miniapps.fromTemplate")}
              </button>
              <button
                type="button"
                className="btn btn--primary"
                onClick={handleNewMiniApp}
                aria-label={t("miniapps.create")}
                title={t("miniapps.create")}
              >
                <PlusIcon />
                {t("miniapps.createLabel")}
              </button>
            </>
          )}
        </div>
      ) : null}

      {libraryDisplayMode === "categories" ? (
        <LibraryByCategory categoryFilter={effectiveCategoryFilter} />
      ) : libraryTab === "commands" ? (
        <CommandsTab />
      ) : libraryTab === "workflows" ? (
        <WorkflowsTab />
      ) : libraryTab === "schedules" ? (
        <SchedulerTab />
      ) : (
        <MiniAppsTab />
      )}

      <MiniAppTemplateDialog
        open={templateDialogOpen}
        templates={templates}
        onSelect={handleSelectTemplate}
        onCancel={() => setTemplateDialogOpen(false)}
      />
    </div>
  );
}
