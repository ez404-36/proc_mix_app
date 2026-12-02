// Single home for the category-field sentinels and the form-side dropdown
// option assembly. Every category editor (CommandForm, ScheduleForm,
// MiniAppMetaModal) must consume THESE sentinels — a local copy silently
// desynchronises the "New category…" flow (the sentinel values are wire
// values, not labels).

/**
 * Dropdown value mapping to "no category". Matches `ALL_CATEGORIES`
 * (`LibraryFilterBar`) by design coincidence: both mean "nothing selected"
 * in their own context.
 */
export const CATEGORY_NONE_SENTINEL = "";

/** Dropdown value that switches the field into inline new-category mode. */
export const CATEGORY_NEW_SENTINEL = "__new__";

/**
 * Unified "By categories" view sentinel selecting ONLY the synthetic
 * uncategorized group. Distinct from any user-typed category name (the
 * dunder prefix avoids collisions with free-form names).
 */
export const UNCATEGORIZED_FILTER = "__uncategorized__";

export interface CategoryDropdownOption {
  value: string;
  label: string;
}

/**
 * Assemble the form category dropdown's options: dedupe trimmed names
 * (case-insensitive) across every source plus the current selection, sort
 * case-insensitively, and frame them with the "no category" and "new
 * category" sentinels. Returns plain `{ value, label }` pairs — structurally
 * compatible with the `Dropdown` component's option type.
 */
export function buildFormCategoryOptions(args: {
  /** Dedupe+sort sources, in priority order (each source is a name list). */
  suggestionSources: ReadonlyArray<ReadonlyArray<string>>;
  /** The currently selected category (always kept visible in the list). */
  current: string;
  /** Localized "No category" label. */
  noneLabel: string;
  /** Localized "New category…" label. */
  newLabel: string;
}): ReadonlyArray<CategoryDropdownOption> {
  const seen = new Set<string>();
  const names: string[] = [];
  const consider = (raw: string): void => {
    const trimmed = raw.trim();
    if (trimmed === "") return;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    names.push(trimmed);
  };
  for (const source of args.suggestionSources) {
    for (const name of source) consider(name);
  }
  consider(args.current);
  names.sort((a, b) => a.localeCompare(b));
  return [
    { value: CATEGORY_NONE_SENTINEL, label: args.noneLabel },
    ...names.map((n) => ({ value: n, label: n })),
    { value: CATEGORY_NEW_SENTINEL, label: args.newLabel },
  ];
}
