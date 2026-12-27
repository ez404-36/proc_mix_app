import { useEffect, useMemo, useState } from "react";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { Message } from "@arco-design/web-react";
import { triggerCommandRun } from "../../services/commandRunner";
import { triggerWorkflowRun } from "../../services/workflowRunner";
import { createMiniApp } from "../../services/miniappActions";
import { listOpenMiniAppWindows } from "../../services/miniappWindow";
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
import { MiniAppTemplateDialog } from "../MiniAppTemplateDialog";
import { useLibraryFilters } from "../../hooks/useLibraryFilters";
import { useCollapsedGroups } from "../../hooks/useCollapsedGroups";
import { useLibraryEntityActions } from "../../hooks/useLibraryEntityActions";
import { useCreationDraftPicker } from "../../hooks/useCreationDraftPicker";
import { CreationDraftModal } from "../CreationDraftModal";
import { LibraryEntityDialogs } from "./LibraryEntityDialogs";
import { ALL_CATEGORIES, LibraryFilterBar } from "./LibraryFilterBar";
import { CategoryGroupSection } from "./CategoryGroupSection";
import { CommandCard, MiniAppCard, WorkflowCard } from "./LibraryCards";
import { LibraryByCategory } from "./LibraryByCategory";
import { libraryCategoryFilterOptions } from "./libraryCategoryFilter";
import type { LibraryEntityType } from "./EntityTypeDialog";
import { UNCATEGORIZED_FILTER } from "../../utils/categoryOptions";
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
  const view = useUIStore((s) => s.commandsView);
  const updateView = useUIStore((s) => s.updateCommandsView);
  // Card wiring + staged-delete/view-dialog state — shared with the unified
  // "By categories" view via the hook.
  const actions = useLibraryEntityActions();
  const { query, setQuery, activeTags, setActiveTags, category, setCategory } =
    useLibraryFilters("commands");
  // Transient table page (1-based); reset to 1 whenever the result set or
  // ordering changes. Not persisted — only the view preference and the
  // query/tags/category filters (via `useLibraryFilters`) are.
  const [page, setPage] = useState<number>(1);
  const { collapsedGroups, toggleGroupOpen } = useCollapsedGroups();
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
                isFavorite={actions.commands.favorites.includes(cmd.id)}
                onToggleFavorite={actions.commands.toggleFavorite}
                onDelete={actions.commands.requestDelete}
                onEdit={actions.commands.edit}
                onView={actions.commands.setView}
                onDuplicate={actions.commands.duplicateAndEdit}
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
            favorites={actions.commands.favorites}
            onRun={(cmd) => void triggerCommandRun(cmd)}
            onView={actions.commands.setView}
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
              isFavorite={actions.commands.favorites.includes(cmd.id)}
              onToggleFavorite={actions.commands.toggleFavorite}
              onDelete={actions.commands.requestDelete}
              onEdit={actions.commands.edit}
              onView={actions.commands.setView}
              onDuplicate={actions.commands.duplicateAndEdit}
              compact={compact}
            />
          ))}
        </div>
      )}

      <LibraryEntityDialogs actions={actions} />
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
  const workflowView = useUIStore((s) => s.workflowsView);
  const updateWorkflowView = useUIStore((s) => s.updateWorkflowsView);
  const actions = useLibraryEntityActions();
  const { query, setQuery, activeTags, setActiveTags, category, setCategory } =
    useLibraryFilters("workflows");
  // Transient table page (1-based); reset on filter/sort/page-size changes.
  const [page, setPage] = useState<number>(1);
  const { collapsedGroups, toggleGroupOpen } = useCollapsedGroups();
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
                onToggleFavorite={actions.workflows.toggleFavorite}
                onDelete={actions.workflows.requestDelete}
                onEdit={actions.workflows.edit}
                onView={actions.workflows.setView}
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
            onView={actions.workflows.setView}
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
              onToggleFavorite={actions.workflows.toggleFavorite}
              onDelete={actions.workflows.requestDelete}
              onEdit={actions.workflows.edit}
              onView={actions.workflows.setView}
              compact={compact}
            />
          ))}
        </div>
      )}

      <LibraryEntityDialogs actions={actions} />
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
  const miniappsView = useUIStore((s) => s.miniappsView);
  const updateMiniappsView = useUIStore((s) => s.updateMiniappsView);
  const actions = useLibraryEntityActions();
  const miniAppTabDrafts = useCreationDraftPicker("miniapp");

  const { query, setQuery, activeTags, setActiveTags, category, setCategory } =
    useLibraryFilters("miniapps");
  // Transient table page (1-based); reset on filter/sort/mode changes.
  const [page, setPage] = useState<number>(1);
  const { collapsedGroups, toggleGroupOpen } = useCollapsedGroups();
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
    miniAppTabDrafts.requestCreate();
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
                onToggleFavorite={actions.miniapps.toggleFavorite}
                onDelete={actions.miniapps.requestDelete}
                onEdit={actions.miniapps.edit}
                onRun={actions.miniapps.run}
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
            onRun={actions.miniapps.run}
            onEdit={actions.miniapps.edit}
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
              onToggleFavorite={actions.miniapps.toggleFavorite}
              onDelete={actions.miniapps.requestDelete}
              onEdit={actions.miniapps.edit}
              onRun={actions.miniapps.run}
              compact={compact}
            />
          ))}
        </div>
      )}

      <LibraryEntityDialogs actions={actions} />

      <CreationDraftModal
        open={miniAppTabDrafts.isOpen}
        drafts={miniAppTabDrafts.drafts}
        entityLabel={t("creationDrafts.entities.miniapp")}
        getDraftTitle={miniAppTabDrafts.getDraftTitle}
        onChoose={miniAppTabDrafts.chooseDraft}
        onCreate={miniAppTabDrafts.createNew}
        onClose={miniAppTabDrafts.close}
      />
    </>
  );
}

export function Library(): ReactElement {
  const { t, i18n } = useTranslation();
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

  const commandDrafts = useCreationDraftPicker(
    "command",
    effectiveCategoryFilter !== "" &&
      effectiveCategoryFilter !== UNCATEGORIZED_FILTER
      ? effectiveCategoryFilter
      : undefined,
  );
  const workflowDrafts = useCreationDraftPicker(
    "workflow",
    effectiveCategoryFilter !== "" &&
      effectiveCategoryFilter !== UNCATEGORIZED_FILTER
      ? effectiveCategoryFilter
      : undefined,
  );
  const scheduleDrafts = useCreationDraftPicker(
    "schedule",
    effectiveCategoryFilter !== "" &&
      effectiveCategoryFilter !== UNCATEGORIZED_FILTER
      ? effectiveCategoryFilter
      : undefined,
  );
  const miniAppDrafts = useCreationDraftPicker(
    "miniapp",
    effectiveCategoryFilter !== "" &&
      effectiveCategoryFilter !== UNCATEGORIZED_FILTER
      ? effectiveCategoryFilter
      : undefined,
  );

  const handleNewCommand = (): void => {
    commandDrafts.requestCreate();
  };

  const handleNewWorkflow = (): void => {
    workflowDrafts.requestCreate();
  };

  const handleNewSchedule = (): void => {
    scheduleDrafts.requestCreate();
  };

  const handleNewMiniApp = (): void => {
    miniAppDrafts.requestCreate();
  };

  /**
   * By-category "create" flow: navigate to the chosen entity type's default
   * creation form. A specific category selected in the header (not "all",
   * not the uncategorized sentinel) pre-fills the new entity's Category
   * field; "all" / uncategorized leave the form's default blank category.
   * The "+ Создать" button + entity-type picker live in `LibraryByCategory`.
   */
  const handleCreateEntity = (type: LibraryEntityType): void => {
    switch (type) {
      case "command":
        commandDrafts.requestCreate();
        break;
      case "workflow":
        workflowDrafts.requestCreate();
        break;
      case "schedule":
        scheduleDrafts.requestCreate();
        break;
      case "miniapp":
        miniAppDrafts.requestCreate();
        break;
    }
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
        // Templates are built in the CURRENT app language: widget labels are
        // literal persisted text, so a Russian app yields a Russian panel.
        setTemplates(
          buildMiniAppSeedsForPlatform(platform, i18n.language),
        );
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
          {/* The category filter lives in the by-category view's toolbar
              (right of the search field) — see `LibraryByCategory`. */}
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
        <LibraryByCategory
          categoryFilter={effectiveCategoryFilter}
          categoryOptions={libraryCategoryFilterOptions(allCategories, t)}
          onCategoryFilterChange={setLibraryCategoryFilter}
          onCreate={handleCreateEntity}
        />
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

      <CreationDraftModal
        open={commandDrafts.isOpen}
        drafts={commandDrafts.drafts}
        entityLabel={t("creationDrafts.entities.command")}
        getDraftTitle={commandDrafts.getDraftTitle}
        onChoose={commandDrafts.chooseDraft}
        onCreate={commandDrafts.createNew}
        onClose={commandDrafts.close}
      />
      <CreationDraftModal
        open={workflowDrafts.isOpen}
        drafts={workflowDrafts.drafts}
        entityLabel={t("creationDrafts.entities.workflow")}
        getDraftTitle={workflowDrafts.getDraftTitle}
        onChoose={workflowDrafts.chooseDraft}
        onCreate={workflowDrafts.createNew}
        onClose={workflowDrafts.close}
      />
      <CreationDraftModal
        open={scheduleDrafts.isOpen}
        drafts={scheduleDrafts.drafts}
        entityLabel={t("creationDrafts.entities.schedule")}
        getDraftTitle={scheduleDrafts.getDraftTitle}
        onChoose={scheduleDrafts.chooseDraft}
        onCreate={scheduleDrafts.createNew}
        onClose={scheduleDrafts.close}
      />
      <CreationDraftModal
        open={miniAppDrafts.isOpen}
        drafts={miniAppDrafts.drafts}
        entityLabel={t("creationDrafts.entities.miniapp")}
        getDraftTitle={miniAppDrafts.getDraftTitle}
        onChoose={miniAppDrafts.chooseDraft}
        onCreate={miniAppDrafts.createNew}
        onClose={miniAppDrafts.close}
      />

    </div>
  );
}
