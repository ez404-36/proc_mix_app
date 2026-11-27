// Shared non-component bits of the unified "By categories" Library mode
// (kept out of `LibraryByCategory.tsx` so that file stays component-only for
// react-refresh). See docs/ideas/projects-mode.md. The sentinels themselves
// live in `utils/categoryOptions.ts`.

import { UNCATEGORIZED_FILTER } from "../../utils/categoryOptions";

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
