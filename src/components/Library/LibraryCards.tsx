// Card components for the Library lists (Commands / Workflows / Mini-Apps).
//
// Extracted from `Library.tsx` so the unified "By categories" view
// (`LibraryByCategory.tsx`) can reuse the exact same cards WITHOUT a circular
// import (Library -> LibraryByCategory -> Library). The classic tabs and this
// file render identical tiles; only the wiring lives in the tabs.
//
// NOTE: cards own their Run actions (via the runner services) and context
// menus; Edit/View/Delete/Favorite flows are passed in by the caller.

import type { MouseEvent as ReactMouseEvent, ReactElement } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { Command, MiniApp, Workflow } from "../../types";
import {
  getCommandDescription,
  getCommandName,
} from "../../utils/commandLabels";
import {
  getMiniAppDescription,
  getMiniAppName,
} from "../../utils/miniappLabels";
import { renderIcon } from "../../utils/iconRenderer";
import { triggerCommandRun } from "../../services/commandRunner";
import { triggerWorkflowRun } from "../../services/workflowRunner";
import { useContextMenu } from "../ContextMenu";
import type { ContextMenuEntry } from "../ContextMenu";
import {
  EditIcon,
  FavoriteIcon,
  RunIcon,
  SpinnerIcon,
  ViewIcon,
} from "../icons";
import { TargetBadge } from "../TargetBadge";
import { useMiniAppWindowStore } from "../../stores/miniappWindowStore";

interface CommandCardProps {
  cmd: Command;
  isFavorite: boolean;
  onToggleFavorite: (id: string) => void;
  onDelete: (id: string) => void;
  onEdit: (cmd: Command) => void;
  /** Double-click opens the read-only view modal (vs. explicit Edit). */
  onView: (cmd: Command) => void;
  /** Create a copy of the command and open its editor. */
  onDuplicate: (cmd: Command) => void;
  /** Render the dense layout: no description, icon-only Run/View buttons. */
  compact?: boolean;
  /**
   * Hide the per-card category chip. Set when the list is grouped BY
   * category — the group header already names the category, so repeating
   * it on every card is redundant.
   */
  hideCategory?: boolean;
}

function buildCommandCardMenuItems(
  cmd: Command,
  isFavorite: boolean,
  t: TFunction,
  actions: {
    onToggleFavorite: (id: string) => void;
    onDelete: (id: string) => void;
    onEdit: (cmd: Command) => void;
    onView: (cmd: Command) => void;
    onDuplicate: (cmd: Command) => void;
  },
): ContextMenuEntry[] {
  return [
    {
      id: "run",
      label: t("contextMenu.run"),
      onSelect: () => {
        void triggerCommandRun(cmd);
      },
    },
    {
      id: "view",
      label: t("contextMenu.view"),
      onSelect: () => actions.onView(cmd),
    },
    {
      id: "duplicate",
      label: t("contextMenu.duplicate"),
      onSelect: () => actions.onDuplicate(cmd),
    },
    {
      id: "favorite",
      label: isFavorite
        ? t("contextMenu.favoriteRemove")
        : t("contextMenu.favoriteAdd"),
      onSelect: () => actions.onToggleFavorite(cmd.id),
    },
    {
      id: "copy-script",
      label: t("contextMenu.copyScript"),
      onSelect: () => {
        void navigator.clipboard.writeText(cmd.script).catch((err: unknown) => {
          console.warn("copy script failed", err);
        });
      },
    },
    { id: "div1", divider: true },
    {
      id: "edit",
      label: t("contextMenu.edit"),
      onSelect: () => actions.onEdit(cmd),
    },
    {
      id: "delete",
      label: t("contextMenu.delete"),
      danger: true,
      onSelect: () => actions.onDelete(cmd.id),
    },
  ];
}

export function CommandCard({
  cmd,
  isFavorite,
  onToggleFavorite,
  onDelete,
  onEdit,
  onView,
  onDuplicate,
  compact = false,
  hideCategory = false,
}: CommandCardProps): ReactElement {
  const { t } = useTranslation();
  const { show } = useContextMenu();
  const favoriteLabel = isFavorite
    ? t("library.unfavorite")
    : t("library.favorite");
  const displayName = getCommandName(cmd, t);
  const displayDesc = getCommandDescription(cmd, t);

  const handleContextMenu = (e: ReactMouseEvent<HTMLDivElement>): void => {
    show({
      event: {
        clientX: e.clientX,
        clientY: e.clientY,
        preventDefault: () => e.preventDefault(),
      },
      items: buildCommandCardMenuItems(cmd, isFavorite, t, {
        onToggleFavorite,
        onDelete,
        onEdit,
        onView,
        onDuplicate,
      }),
    });
  };

  // Double-click anywhere on the card runs the command — the tile's primary
  // quick action. The read-only view stays explicit (View button / context
  // menu). Inner controls (the favorite-toggle and the Run/View buttons)
  // stopPropagation on their own click handlers so a quick double-click on
  // those does NOT also trigger the card-level run.
  const handleDoubleClick = (e: ReactMouseEvent<HTMLDivElement>): void => {
    e.preventDefault();
    void triggerCommandRun(cmd);
  };

  const handleFavoriteClick = (e: ReactMouseEvent<HTMLButtonElement>): void => {
    e.stopPropagation();
    onToggleFavorite(cmd.id);
  };

  const handleRunClick = (e: ReactMouseEvent<HTMLButtonElement>): void => {
    e.stopPropagation();
    void triggerCommandRun(cmd);
  };

  const handleViewClick = (e: ReactMouseEvent<HTMLButtonElement>): void => {
    e.stopPropagation();
    onView(cmd);
  };

  return (
    <div
      className={`list-tile list-tile--command${compact ? " list-tile--compact" : ""}`}
      onContextMenu={handleContextMenu}
      onDoubleClick={handleDoubleClick}
    >
      <div className="list-tile__head">
        <div className="list-tile__heading">
          {/* Full tiles already show the description. In compact mode, use
              the native title as extra room for description, falling back to
              the name only when no description exists. */}
          <h3
            className="list-tile__title"
            title={compact ? displayDesc || displayName : undefined}
          >
            {displayName}
          </h3>
          {!compact && displayDesc ? (
            <p className="list-tile__desc">{displayDesc}</p>
          ) : null}
        </div>
        {/* Compact tiles omit head controls so the name gets the full width. */}
        {!compact ? (
          <button
            type="button"
            className={`favorite-toggle${isFavorite ? " is-on" : ""}`}
            onClick={handleFavoriteClick}
            onDoubleClick={(e) => e.stopPropagation()}
            aria-label={favoriteLabel}
            title={favoriteLabel}
          >
            <FavoriteIcon filled={isFavorite} />
          </button>
        ) : null}
      </div>
      <div className="list-tile__meta">
        <TargetBadge target={cmd.target} />
        {!compact && cmd.shell ? (
          <span className="shell-badge">{cmd.shell}</span>
        ) : null}
        {!hideCategory &&
        cmd.categoryId !== undefined &&
        cmd.categoryId.trim() !== "" ? (
          <span className="category-chip">{cmd.categoryId}</span>
        ) : null}
        {cmd.tags.map((tag) => (
          <span key={tag} className="tag-chip">
            {tag}
          </span>
        ))}
      </div>
      {!compact ? (
        <div className="list-tile__actions">
          <button
            type="button"
            className="btn btn--run"
            onClick={handleRunClick}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            <RunIcon />
            {t("common.run")}
          </button>
          <button
            type="button"
            className="btn btn--view"
            onClick={handleViewClick}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            <span className="btn--view-icon">
              <ViewIcon />
            </span>
            {t("library.view")}
          </button>
        </div>
      ) : null}
    </div>
  );
}

interface WorkflowCardProps {
  workflow: Workflow;
  onToggleFavorite: (id: string) => void;
  onDelete: (id: string) => void;
  onEdit: (workflow: Workflow) => void;
  /** Double-click opens the read-only view modal (vs. explicit Edit). */
  onView: (workflow: Workflow) => void;
  /** Render the dense layout: no description, icon-only Run/View buttons. */
  compact?: boolean;
  /**
   * Hide the per-card category chip. Set when the list is grouped BY
   * category — the group header already names the category, so repeating
   * it on every card is redundant. Mirrors {@link CommandCardProps.hideCategory}.
   */
  hideCategory?: boolean;
}

function buildWorkflowCardMenuItems(
  workflow: Workflow,
  t: TFunction,
  actions: {
    onToggleFavorite: (id: string) => void;
    onDelete: (id: string) => void;
    onEdit: (workflow: Workflow) => void;
    onView: (workflow: Workflow) => void;
  },
): ContextMenuEntry[] {
  return [
    {
      id: "run",
      label: t("contextMenu.run"),
      onSelect: () => {
        void triggerWorkflowRun(workflow);
      },
    },
    {
      id: "view",
      label: t("contextMenu.view"),
      onSelect: () => actions.onView(workflow),
    },
    {
      id: "favorite",
      label: workflow.favorite
        ? t("contextMenu.favoriteRemove")
        : t("contextMenu.favoriteAdd"),
      onSelect: () => actions.onToggleFavorite(workflow.id),
    },
    { id: "div1", divider: true },
    {
      id: "edit",
      label: t("contextMenu.edit"),
      onSelect: () => actions.onEdit(workflow),
    },
    {
      id: "delete",
      label: t("contextMenu.delete"),
      danger: true,
      onSelect: () => actions.onDelete(workflow.id),
    },
  ];
}

export function WorkflowCard({
  workflow,
  onToggleFavorite,
  onDelete,
  onEdit,
  onView,
  compact = false,
  hideCategory = false,
}: WorkflowCardProps): ReactElement {
  const { t } = useTranslation();
  const { show } = useContextMenu();
  const favoriteLabel = workflow.favorite
    ? t("workflow.unfavorite")
    : t("workflow.favorite");

  const handleContextMenu = (e: ReactMouseEvent<HTMLDivElement>): void => {
    show({
      event: {
        clientX: e.clientX,
        clientY: e.clientY,
        preventDefault: () => e.preventDefault(),
      },
      items: buildWorkflowCardMenuItems(workflow, t, {
        onToggleFavorite,
        onDelete,
        onEdit,
        onView,
      }),
    });
  };

  const handleDoubleClick = (e: ReactMouseEvent<HTMLDivElement>): void => {
    e.preventDefault();
    void triggerWorkflowRun(workflow);
  };

  const handleFavoriteClick = (e: ReactMouseEvent<HTMLButtonElement>): void => {
    e.stopPropagation();
    onToggleFavorite(workflow.id);
  };

  const handleRunClick = (e: ReactMouseEvent<HTMLButtonElement>): void => {
    e.stopPropagation();
    void triggerWorkflowRun(workflow);
  };

  const handleViewClick = (e: ReactMouseEvent<HTMLButtonElement>): void => {
    e.stopPropagation();
    onView(workflow);
  };

  return (
    <div
      className={`list-tile list-tile--workflow${compact ? " list-tile--compact" : ""}`}
      onContextMenu={handleContextMenu}
      onDoubleClick={handleDoubleClick}
    >
      <div className="list-tile__head">
        <div className="list-tile__heading">
          <h3 className="list-tile__title" title={workflow.name}>
            {workflow.name}
          </h3>
          {!compact && workflow.description ? (
            <p className="list-tile__desc">{workflow.description}</p>
          ) : null}
        </div>
        {/* Compact tiles omit head controls so the name gets the full width. */}
        {!compact ? (
          <button
            type="button"
            className={`favorite-toggle${workflow.favorite ? " is-on" : ""}`}
            onClick={handleFavoriteClick}
            onDoubleClick={(e) => e.stopPropagation()}
            aria-label={favoriteLabel}
            title={favoriteLabel}
          >
            <FavoriteIcon filled={workflow.favorite} />
          </button>
        ) : null}
      </div>
      <div className="list-tile__meta">
        {!hideCategory &&
        workflow.categoryId !== undefined &&
        workflow.categoryId.trim() !== "" ? (
          <span className="category-chip">{workflow.categoryId}</span>
        ) : null}
        {workflow.tags.map((tag) => (
          <span key={tag} className="tag-chip">
            {tag}
          </span>
        ))}
      </div>
      {!compact ? (
        <div className="list-tile__actions">
          <button
            type="button"
            className="btn btn--run"
            onClick={handleRunClick}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            <RunIcon />
            {t("workflow.run")}
          </button>
          <button
            type="button"
            className="btn btn--view"
            onClick={handleViewClick}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            <span className="btn--view-icon">
              <ViewIcon />
            </span>
            {t("workflow.view")}
          </button>
        </div>
      ) : null}
    </div>
  );
}

interface MiniAppCardProps {
  miniapp: MiniApp;
  onToggleFavorite: (id: string) => void;
  onDelete: (miniapp: MiniApp) => void;
  onEdit: (miniapp: MiniApp) => void;
  onRun: (miniapp: MiniApp) => void;
  /** Render the dense layout: no description, icon-only Run/Edit buttons. */
  compact?: boolean;
  /**
   * Hide the per-card category chip. Set when the list is grouped BY
   * category — the group header already names the category, so repeating
   * it on every card is redundant. Mirrors {@link CommandCardProps.hideCategory}.
   */
  hideCategory?: boolean;
}

function buildMiniAppCardMenuItems(
  miniapp: MiniApp,
  t: TFunction,
  actions: {
    onToggleFavorite: (id: string) => void;
    onDelete: (miniapp: MiniApp) => void;
    onEdit: (miniapp: MiniApp) => void;
    onRun: (miniapp: MiniApp) => void;
  },
): ContextMenuEntry[] {
  return [
    {
      id: "run",
      label: t("contextMenu.run"),
      onSelect: () => actions.onRun(miniapp),
    },
    {
      id: "favorite",
      label: miniapp.favorite
        ? t("contextMenu.favoriteRemove")
        : t("contextMenu.favoriteAdd"),
      onSelect: () => actions.onToggleFavorite(miniapp.id),
    },
    { id: "div1", divider: true },
    {
      id: "edit",
      label: t("contextMenu.edit"),
      onSelect: () => actions.onEdit(miniapp),
    },
    {
      id: "delete",
      label: t("contextMenu.delete"),
      danger: true,
      onSelect: () => actions.onDelete(miniapp),
    },
  ];
}

export function MiniAppCard({
  miniapp,
  onToggleFavorite,
  onDelete,
  onEdit,
  onRun,
  compact = false,
  hideCategory = false,
}: MiniAppCardProps): ReactElement {
  const { t } = useTranslation();
  const { show } = useContextMenu();
  const favoriteLabel = miniapp.favorite
    ? t("miniapps.unfavorite")
    : t("miniapps.favorite");

  // Seed mini-apps render their translated labels; user-created ones their
  // literal `name` / `description`.
  const displayName = getMiniAppName(miniapp, t);
  const displayDescription = getMiniAppDescription(miniapp, t);

  const widgetCount = miniapp.widgets.length;
  const widgetLabel = t("miniapps.widgetsCount", { count: widgetCount });

  // The Rust side already refuses to open a second OS window for the same
  // mini-app id (`miniapp_window::open` focuses the existing one instead —
  // see its unit tests). This mirror of that state is purely a UX signal:
  // while running, the tile shows a loader + "Running" in place of the Run
  // button and the button is disabled, so a click cannot even ATTEMPT a
  // second `openMiniAppWindow` call.
  const isRunning = useMiniAppWindowStore((s) => s.runningIds.has(miniapp.id));

  const handleFavoriteClick = (e: ReactMouseEvent<HTMLButtonElement>): void => {
    e.stopPropagation();
    onToggleFavorite(miniapp.id);
  };

  const handleRunClick = (e: ReactMouseEvent<HTMLButtonElement>): void => {
    e.stopPropagation();
    if (isRunning) return;
    onRun(miniapp);
  };

  // Double-click runs the mini-app (opens its standalone window) — the same
  // guard as the Run button: an already-running window is focused by the
  // backend, but the tile-level handler never even attempts a second call.
  const handleDoubleClick = (e: ReactMouseEvent<HTMLDivElement>): void => {
    e.preventDefault();
    if (isRunning) return;
    onRun(miniapp);
  };

  const handleEditClick = (e: ReactMouseEvent<HTMLButtonElement>): void => {
    e.stopPropagation();
    onEdit(miniapp);
  };

  const handleContextMenu = (e: ReactMouseEvent<HTMLDivElement>): void => {
    show({
      event: {
        clientX: e.clientX,
        clientY: e.clientY,
        preventDefault: () => e.preventDefault(),
      },
      items: buildMiniAppCardMenuItems(miniapp, t, {
        onToggleFavorite,
        onDelete,
        onEdit,
        onRun,
      }),
    });
  };

  return (
    <div
      className={`list-tile list-tile--miniapp${compact ? " list-tile--compact" : ""}`}
      onContextMenu={handleContextMenu}
      onDoubleClick={handleDoubleClick}
    >
      <div className="list-tile__head">
        <div className="list-tile__heading">
          <h3 className="list-tile__title" title={displayName}>
            {renderIcon(miniapp.icon, 20, "list-tile__icon")}
            {displayName}
          </h3>
          {!compact && displayDescription ? (
            <p className="list-tile__desc">{displayDescription}</p>
          ) : null}
        </div>
        {/* Compact tiles omit head controls so the name gets the full width. */}
        {!compact ? (
          <button
            type="button"
            className={`favorite-toggle${miniapp.favorite ? " is-on" : ""}`}
            onClick={handleFavoriteClick}
            onDoubleClick={(e) => e.stopPropagation()}
            aria-label={favoriteLabel}
            title={favoriteLabel}
          >
              <FavoriteIcon filled={miniapp.favorite} />
          </button>
        ) : null}
      </div>
      <div className="list-tile__meta">
        {!compact ? <span className="shell-badge">{widgetLabel}</span> : null}
        {!hideCategory &&
        miniapp.categoryId !== undefined &&
        miniapp.categoryId.trim() !== "" ? (
          <span className="category-chip">{miniapp.categoryId}</span>
        ) : null}
        {miniapp.tags.map((tag) => (
          <span key={tag} className="tag-chip">
            {tag}
          </span>
        ))}
      </div>
      {!compact ? (
        <div className="list-tile__actions">
          <button
            type="button"
            className={`btn btn--run${isRunning ? " is-running" : ""}`}
            onClick={handleRunClick}
            onDoubleClick={(e) => e.stopPropagation()}
            disabled={isRunning}
          >
            {isRunning ? <SpinnerIcon /> : <RunIcon />}
            {isRunning ? t("miniapps.running") : t("miniapps.run")}
          </button>
          {/* The outlined variant tints its glyph via the `btn--edit-icon`
              wrapper — a bare glyph renders in the neutral label colour, which
              defeats the point of the variant. */}
          <button
            type="button"
            className="btn btn--edit"
            onClick={handleEditClick}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            <span className="btn--edit-icon">
              <EditIcon />
            </span>
            {t("miniapps.edit")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
