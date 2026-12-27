import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: unknown) => invokeMock(cmd, args),
}));

import { useRuntimeShellDefaults } from "./useRuntimeShellDefaults";
import {
  __resetPlatformCacheForTests,
  getPlatform,
} from "../utils/platform";
import {
  __resetAvailableShellsCacheForTests,
  loadAvailableShells,
} from "../utils/shells";

beforeEach(() => {
  invokeMock.mockReset();
  __resetPlatformCacheForTests();
  __resetAvailableShellsCacheForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useRuntimeShellDefaults", () => {
  it("waits for platform and shell detection instead of defaulting to bash", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "get_platform") return Promise.resolve("windows");
      if (cmd === "get_available_shells") {
        return Promise.resolve(["powershell", "cmd", "bash"]);
      }
      return Promise.reject(new Error(`unexpected IPC command: ${cmd}`));
    });

    const { result } = renderHook(() => useRuntimeShellDefaults());

    expect(result.current).toBeNull();

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current).toEqual({
      platform: "windows",
      shells: ["powershell", "cmd", "bash"],
    });
  });

  it("returns cached startup values synchronously", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "get_platform") return Promise.resolve("windows");
      if (cmd === "get_available_shells") return Promise.resolve(["cmd"]);
      return Promise.reject(new Error(`unexpected IPC command: ${cmd}`));
    });

    await Promise.all([getPlatform(), loadAvailableShells()]);

    const { result } = renderHook(() => useRuntimeShellDefaults());
    expect(result.current).toEqual({ platform: "windows", shells: ["cmd"] });
  });
});
