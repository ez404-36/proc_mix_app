import { useCallback, useState } from "react";

/**
 * Which category/group accordion sections are collapsed, keyed by group key
 * ("" = the synthetic uncategorized group). Default-open: a key is collapsed
 * only when present. Shared by every grouped Library list (the three classic
 * tabs, the Schedules tab, and the unified "By categories" view) — the
 * state is intentionally per-consumer and transient (not persisted).
 */
export function useCollapsedGroups(): {
  collapsedGroups: ReadonlySet<string>;
  toggleGroupOpen: (key: string) => void;
} {
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(
    () => new Set(),
  );
  const toggleGroupOpen = useCallback((key: string): void => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);
  return { collapsedGroups, toggleGroupOpen };
}
