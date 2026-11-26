// Shared non-component bits of the unified "By categories" Library mode
// (kept out of `LibraryByCategory.tsx` so that file stays component-only for
// react-refresh). See docs/ideas/projects-mode.md.

/**
 * Dropdown sentinel selecting ONLY the synthetic uncategorized group.
 * Distinct from `ALL_CATEGORIES` ("") and from any user-typed category name
 * (categories are free-form, so the dunder prefix avoids collisions).
 */
export const UNCATEGORIZED_FILTER = "__uncategorized__";

/** Header-dropdown options for the unified view's category filter. */
export function libraryCategoryFilterOptions(
  allCategories: ReadonlyArray<string>,
  t: (key: string) => string,
): ReadonlyArray<{ value: string; label: string }> {
  return [
    { value: "", label: t("library.allCategories") },
    ...allCategories.map((cat) => ({ value: cat, label: cat })),
    { value: UNCATEGORIZED_FILTER, label: t("listView.uncategorized") },
  ];
}
