import { useEffect, useState } from "react";
import type { PlatformOrUnknown } from "../types/platform";
import type { Shell } from "../types";
import { getCachedPlatform, getPlatform } from "../utils/platform";
import {
  getCachedAvailableShells,
  loadAvailableShells,
} from "../utils/shells";

export interface RuntimeShellDefaults {
  platform: PlatformOrUnknown;
  shells: ReadonlyArray<Shell>;
}

function readCachedDefaults(): RuntimeShellDefaults | null {
  const platform = getCachedPlatform();
  const shells = getCachedAvailableShells();
  return platform !== null && shells !== null ? { platform, shells } : null;
}

/**
 * Resolve the runtime facts required to initialize a command form's shell
 * default. Returns the cached values synchronously when startup prewarm has
 * already finished; otherwise loads them and returns `null` for one render
 * cycle instead of silently initializing with the Linux fallback.
 */
export function useRuntimeShellDefaults(): RuntimeShellDefaults | null {
  const [defaults, setDefaults] = useState<RuntimeShellDefaults | null>(
    readCachedDefaults,
  );

  useEffect(() => {
    if (defaults !== null) return;

    let isActive = true;
    void Promise.all([getPlatform(), loadAvailableShells()]).then(
      ([platform, shells]) => {
        if (isActive) setDefaults({ platform, shells });
      },
    );

    return () => {
      isActive = false;
    };
  }, [defaults]);

  return defaults;
}
