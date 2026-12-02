import { Fragment, useEffect, useMemo, useState } from "react";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import {
  listOpenMiniAppWindows,
} from "../../services/miniappWindow";
import { useCommandStore } from "../../stores/commandStore";
import { useMiniAppStore } from "../../stores/miniappStore";
import { useMiniAppWindowStore } from "../../stores/miniappWindowStore";
import { useScheduleStore } from "../../stores/scheduleStore";
import { useWorkflowStore } from "../../stores/workflowStore";
import type { Command, MiniApp, Schedule, Workflow } from "../../types";
import { getCommandName } from "../../utils/commandLabels";
import {
  collectTagsFrom,
  filterCommands,
  globalCommands,
} from "../../utils/commandFilters";
import { filterEntities } from "../../utils/libraryFilters";
import { matchesMiniAppQuery } from "../../utils/miniappFilters";
import { matchesWorkflowQuery } from "../../utils/workflowFilters";
import {
  sortCommands,
  sortMiniApps,
  sortSchedules,
  sortWorkflows,
} from "../../utils/sortLists";
import {
  UNCATEGORIZED_FILTER,
} from "../../utils/categoryOptions";
import { Dropdown, type DropdownOption } from "../Dropdown";
import { PlusIcon } from "../icons";
import { useCollapsedGroups } from "../../hooks/useCollapsedGroups";
import { useLibraryEntityActions } from "../../hooks/useLibraryEntityActions";
import {
  EntityTypeDialog,
  type LibraryEntityType,
} from "./EntityTypeDialog";
import { ScheduleCard } from "../Scheduler";
import { LibraryEntityDialogs } from "./LibraryEntityDialogs";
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
  categoryOptions,
  onCategoryFilterChange,
  onCreate,
}: {
  /**
   * Category filter from `uiStore.libraryCategoryFilter`, normalized by the
   * caller against the live category universe (a stale named category
   * degrades to "all", like the per-tab filters do).
   */
  categoryFilter: string;
  /** Dropdown options for the toolbar's category filter (see `Library`). */
  categoryOptions: ReadonlyArray<DropdownOption>;
  /** Update `uiStore.libraryCategoryFilter` ("" = all categories). */
  onCategoryFilterChange: (value: string) => void;
  /**
   * Navigate to the chosen entity type's default creation form (the
   * "+ Создать" flow; the caller owns the navigation + category pre-fill).
   */
  onCreate: (type: LibraryEntityType) => void;
}): ReactElement {
  const { t } = useTranslation();
  const allCommands = useCommandStore((s) => s.commands);
  const workflows = useWorkflowStore((s) => s.workflows);
  const schedules = useScheduleStore((s) => s.schedules);
  const miniapps = useMiniAppStore((s) => s.miniapps);
  const [query, setQuery] = useState("");
  // Tag filter (chips row). ANY semantics via the shared `filterEntities`,
  // like every classic tab. Schedules carry no tags, so they only respond
  // to the query.
  const [activeTags, setActiveTags] = useState<string[]>([]);
  // The entity-type picker for the "+ Создать" button in the toolbar.
  const [createDialogOpen, setCreateDialogOpen] = useState<boolean>(false);
  const { collapsedGroups, toggleGroupOpen } = useCollapsedGroups();
  // Card wiring (edit/view/run/delete/favorite) + staged-delete and
  // view-modal state — shared with the classic tabs via the hook.
  const actions = useLibraryEntityActions();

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
    // in `categoryScoped` above). Schedules carry no tags, so under an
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

  const filtersActive = query.trim() !== "" || effectiveTags.length > 0;

  const toggleTag = (tag: string): void => {
    setActiveTags((prev) =>
      prev.includes(tag) ? prev.filter((t2) => t2 !== tag) : [...prev, tag],
    );
  };

  const clearFilters = (): void => {
    setQuery("");
    setActiveTags([]);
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
                isFavorite={actions.commands.favorites.includes(cmd.id)}
                onToggleFavorite={actions.commands.toggleFavorite}
                onDelete={actions.commands.requestDelete}
                onEdit={actions.commands.edit}
                onView={actions.commands.setView}
                onDuplicate={actions.commands.duplicateAndEdit}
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
                onToggleFavorite={actions.workflows.toggleFavorite}
                onDelete={actions.workflows.requestDelete}
                onEdit={actions.workflows.edit}
                onView={actions.workflows.setView}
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
                onView={actions.schedules.setView}
                onRun={actions.schedules.run}
                onToggle={actions.schedules.toggleEnabled}
                onEdit={actions.schedules.edit}
                onDelete={actions.schedules.requestDelete}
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
                onToggleFavorite={actions.miniapps.toggleFavorite}
                onDelete={actions.miniapps.requestDelete}
                onEdit={actions.miniapps.edit}
                onRun={actions.miniapps.run}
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
        <Dropdown
          value={categoryFilter}
          options={categoryOptions}
          onChange={onCategoryFilterChange}
          ariaLabel={t("library.filterByCategory")}
        />
        <button
          type="button"
          className="btn btn--primary library-toolbar__create"
          onClick={() => setCreateDialogOpen(true)}
          aria-label={t("library.createButton")}
          title={t("library.createButton")}
        >
          <PlusIcon />
          {t("library.createButton")}
        </button>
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

      {/* Delete-confirm + read-only view dialogs, shared with the tabs. */}
      <LibraryEntityDialogs actions={actions} />

      <EntityTypeDialog
        open={createDialogOpen}
        onSelect={(type) => {
          setCreateDialogOpen(false);
          onCreate(type);
        }}
        onCancel={() => setCreateDialogOpen(false)}
      />
    </>
  );
}
