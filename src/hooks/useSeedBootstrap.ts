import { useEffect } from "react";
import { useCommandStore } from "../stores/commandStore";
import { useMiniAppStore } from "../stores/miniappStore";
import { useScheduleStore } from "../stores/scheduleStore";
import { useWorkflowStore } from "../stores/workflowStore";
import { getPlatform } from "../utils/platform";
import { loadAvailableShells } from "../utils/shells";
import type { Platform } from "../types/platform";

/**
 * One-shot effect that bootstraps the command library at app start:
 *
 *   1. Hydrate the Zustand store from the Rust-backed SQLite database.
 *      On first launch this returns an empty array; on subsequent
 *      launches it returns whatever the user has saved.
 *   2. Resolve the host platform and available shells before any create
 *      form can be opened. The platform is required both for seeding an
 *      empty library and for the CREATE-form shell default; a non-empty
 *      library must not skip that prewarm.
 *   3. If (and only if) the hydrated set is empty, write the demo seed
 *      entries into the store + database. Seeds are therefore created
 *      exactly once per machine — subsequent restarts skip this branch
 *      and just load the persisted rows.
 *
 * Mini-apps have no seed step: their store is hydrated in parallel like
 * workflows/schedules, and the built-in examples are offered on demand via
 * the Library's "From template" menu (`miniappSeeds.ts`) instead of being
 * auto-created on first launch.
 *
 * Safe to mount once at the App level. `hydrateFromDb` and
 * `initializeSeeds` are idempotent so a React Strict Mode double-
 * invocation is a no-op for the second pass.
 */
export function useSeedBootstrap(): void {
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      // Prewarm the runtime defaults while DB hydration continues. The
      // same `getPlatform()` promise is reused for seeding below, so the
      // empty-library path performs one IPC request, not two.
      const platformPromise = getPlatform();
      void loadAvailableShells();

      // Hydrate workflows in parallel with commands — the two stores are
      // independent and the workflow library has no seed step, so a
      // fire-and-forget hydrate is enough. Errors are swallowed inside
      // `hydrateFromDb` (it still flips `hydrated`), so no await chain is
      // needed here.
      void useWorkflowStore.getState().hydrateFromDb();

      // Hydrate schedules in parallel too — independent store, no seed step,
      // errors swallowed inside `hydrateFromDb`.
      void useScheduleStore.getState().hydrateFromDb();

      // Mini-apps have no seed step either — hydrate in parallel too.
      void useMiniAppStore.getState().hydrateFromDb();

      await useCommandStore.getState().hydrateFromDb();
      if (cancelled) return;

      if (useCommandStore.getState().commands.length > 0) return;

      const platform = await platformPromise;
      if (cancelled) return;
      const resolved: Platform = platform === "unknown" ? "linux" : platform;
      useCommandStore.getState().initializeSeeds(resolved);
    })();
    return () => {
      cancelled = true;
    };
  }, []);
}
