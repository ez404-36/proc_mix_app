import type { TFunction } from "i18next";
import type {
  Command,
  Shell,
  VariableSpec,
  OutputSchema,
  EntitySoundConfig,
} from "../../types";
import type { PlatformOrUnknown } from "../../types/platform";
import type { DropdownOption } from "../Dropdown";
import {
  getCommandDescription,
  getCommandName,
} from "../../utils/commandLabels";
import { makeRowId } from "../../utils/commandFormState";
import { isRecord, stringArrayOrDefault } from "../../utils/creationDraftPayload";
import type { EnvRow, FormState, VariableRow } from "../../types/commandForm";

export type {
  EnvRow,
  FormErrors,
  FormState,
  FormTab,
  RunLine,
  RunResult,
  RunStatus,
  VariableRow,
} from "../../types/commandForm";
export {
  CANCEL_FALLBACK_MS,
  CANCEL_GRACE_MS,
  envRowsToRecord,
  INITIAL_RUN_RESULT,
  makeRowId,
  parseTimeoutSeconds,
  rowsToVariableSpecs,
  syncScriptDefaultsToRows,
  syncVariableDefaultToScript,
} from "../../utils/commandFormState";

/**
 * Every logical shell name the form is willing to surface. The Rust
 * executor accepts these verbatim (see `Shell` in src/types/command.ts
 * for the mapping). At runtime this list is filtered down to the
 * shells actually detected on the host PATH — see `buildShellOptions`.
 */
export const ALL_SHELLS: readonly Shell[] = [
  "bash",
  "zsh",
  "sh",
  "fish",
  "pwsh",
  "powershell",
  "cmd",
];

export function isShell(value: string): value is Shell {
  return (ALL_SHELLS as readonly string[]).includes(value);
}

/**
 * Default shell to preselect when creating a new command, picked from the
 * host OS. Windows defaults to `powershell` (PS 5.1, ships with every
 * Windows install) rather than `pwsh` which requires a separate install.
 */
export function defaultShellForPlatform(
  platform: PlatformOrUnknown | null,
): Shell {
  switch (platform) {
    case "macos":
      return "zsh";
    case "windows":
      return "powershell";
    case "linux":
    case "unknown":
    case null:
    default:
      return "bash";
  }
}

/**
 * Fallback order for a CREATE form when the platform's first-choice
 * shell is not installed. Prefer native shells before Unix-like shells:
 * on Windows this prevents Git Bash / WSL bash (which may be on PATH)
 * from beating cmd just because `bash` is earlier in detection order.
 */
function fallbackShellsForPlatform(
  platform: PlatformOrUnknown | null,
): ReadonlyArray<Shell> {
  switch (platform) {
    case "macos":
      return ["zsh", "bash", "sh"];
    case "windows":
      return ["powershell", "cmd", "pwsh"];
    case "linux":
    case "unknown":
    case null:
    default:
      return ["bash", "sh", "zsh"];
  }
}

/**
 * Pick the shell to pre-select for a fresh CREATE form. Prefers the
 * platform default when it's actually installed; otherwise falls back
 * to the first detected shell; otherwise returns the platform default
 * anyway (zero-detection case — the form will still render and show a
 * warning hint, but the user has to type the script themselves).
 */
export function pickCreateModeShell(
  platform: PlatformOrUnknown | null,
  available: ReadonlyArray<Shell>,
): Shell {
  const preferred = defaultShellForPlatform(platform);
  if (available.includes(preferred)) return preferred;
  const fallback = fallbackShellsForPlatform(platform).find((shell) =>
    available.includes(shell),
  );
  if (fallback !== undefined) return fallback;
  if (available.length > 0) {
    const first = available[0];
    if (first !== undefined) return first;
  }
  return preferred;
}

/**
 * Build the dropdown options list for the shell field. Order:
 *   1. If `currentValue` is not in `available`, prepend it as a
 *      disabled option with a localized "(not available)" suffix so
 *      the user can see what is stored without being able to re-pick
 *      it. This is the cross-machine / stale-seed case.
 *   2. Followed by every detected shell in detection order.
 *
 * `currentValue` is the form's current `shell` field, which may be a
 * shell stored on an edited command, or the create-mode default.
 */
export function buildShellOptions(
  currentValue: Shell,
  available: ReadonlyArray<Shell>,
  unavailableSuffix: string,
): ReadonlyArray<DropdownOption> {
  const options: DropdownOption[] = [];
  if (!available.includes(currentValue)) {
    options.push({
      value: currentValue,
      label: `${currentValue} ${unavailableSuffix}`,
      disabled: true,
    });
  }
  for (const sh of available) {
    options.push({ value: sh, label: sh });
  }
  return options;
}

/** Regex enforced on every variable row's `name` field. */
export const VARIABLE_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export type VariableRowErrorKind = "invalidName" | "duplicateName";

/**
 * Compute per-row errors. Returned as a parallel array so rendering
 * can index it by position; the order matches `rows`.
 *
 * Rules:
 *   - First-name-wins for duplicates: the SECOND (and later) occurrence
 *     of a given name receives the `duplicateName` error. The first
 *     occurrence is treated as the canonical entry. This matches the
 *     intuition that the user is most likely about to rename the row
 *     they just added.
 *   - The duplicate check is case-sensitive ("FOO" and "foo" are
 *     distinct).
 *   - The invalid-name check runs independently and takes priority over
 *     duplicate: an invalid-named row is also not eligible to "claim"
 *     a name for the duplicate check, so a second row with the same
 *     invalid name still reports invalidName, never duplicate.
 *   - Empty names are reported as invalidName (they don't match the
 *     regex). This blocks submit until the user types something.
 */
export function computeVariableErrors(
  rows: ReadonlyArray<VariableRow>,
): ReadonlyArray<VariableRowErrorKind | undefined> {
  const seen = new Set<string>();
  return rows.map((row) => {
    if (!VARIABLE_NAME_RE.test(row.name)) {
      return "invalidName";
    }
    if (seen.has(row.name)) {
      return "duplicateName";
    }
    seen.add(row.name);
    return undefined;
  });
}

/**
 * Hydrate the form state's variable rows from a persisted command's
 * spec list. The reverse of {@link rowsToVariableSpecs}.
 *
 * `promptAtRuntime` resolution:
 *   - If the spec carries an explicit `promptAtRuntime` flag (new
 *     records that combine default + prompt), use it verbatim.
 *   - Otherwise fall back to the legacy convention: prompt iff
 *     `defaultValue` is absent.
 */
export function specsToVariableRows(
  specs: ReadonlyArray<VariableSpec>,
): VariableRow[] {
  return specs.map((spec) => ({
    rowId: makeRowId(),
    name: spec.name,
    defaultValue: spec.defaultValue ?? "",
    description: spec.description ?? "",
    sensitive: spec.sensitive ?? false,
    promptAtRuntime:
      spec.promptAtRuntime !== undefined
        ? spec.promptAtRuntime
        : spec.defaultValue === undefined,
    // Hydrated rows already have a real name, so the touched flag is
    // true: showing a validation error on a persisted (necessarily
    // valid) name is fine, but more importantly it would surface
    // legitimately if the user clears the field later.
    nameTouched: true,
  }));
}

/**
 * Convert a `Command.env` record (KEY → value) to an array of `EnvRow`s
 * suitable for the form's env tab. Each entry gets a fresh `rowId`.
 *
 * Returns an empty array when `env` is `undefined` or empty.
 */
export function recordToEnvRows(
  env: Record<string, string> | undefined,
): EnvRow[] {
  if (!env) return [];
  return Object.entries(env).map(([key, value]) => ({
    rowId: makeRowId(),
    key,
    value,
  }));
}

export function buildInitialState(
  command: Command | null,
  mode: "create" | "edit",
  t: TFunction,
  platform: PlatformOrUnknown | null,
  availableShells: ReadonlyArray<Shell>,
  /** Optional pre-filled script for the create path (from ScriptFirstCreator). */
  initialScript?: string,
  /**
   * Optional pre-filled category NAME for the create path (from the
   * by-category Library view's "+ Создать" flow).
   */
  initialCategory?: string,
): FormState {
  if (mode === "edit" && command) {
    // For seeds, use the localized labels so the user sees and edits the
    // human-readable values. On save we drop the i18n keys and store the
    // literal strings the user just confirmed. The stored shell is kept
    // verbatim — if it's not installed on this host the dropdown will
    // render it as a disabled option so the user is aware.
    return {
      name: getCommandName(command, t),
      description: getCommandDescription(command, t) ?? "",
      script: command.script,
      shell:
        command.shell ?? pickCreateModeShell(platform, availableShells),
      tags: [...command.tags],
      category: command.categoryId ?? "",
      runAsAdmin: command.runAsAdmin,
      variables: command.variables ? specsToVariableRows(command.variables) : [],
      timeoutSeconds: command.timeoutSeconds !== undefined
        ? String(command.timeoutSeconds)
        : "",
      disableHints: false,
      outputSchema: command.outputSchema,
      envRows: recordToEnvRows(command.env),
      workingDir: command.workingDir ?? "",
      promptWorkingDir: command.promptWorkingDir ?? false,
      // A missing target on the stored command means "local" (the executor
      // default). Carry it verbatim otherwise so an edit preserves the host.
      target: command.target ?? { kind: "local" },
      promptSshPassword: command.promptSshPassword ?? false,
      apiEnabled: command.apiEnabled ?? false,
      apiSlug: command.apiSlug ?? "",
      explorerEnabled: command.explorerEnabled ?? false,
      explorerPathVariable: command.explorerPathVariable ?? "",
      sound: command.sound,
    };
  }
  return {
    name: "",
    description: "",
    // When coming from ScriptFirstCreator, the script is pre-filled.
    script: initialScript ?? "",
    shell: pickCreateModeShell(platform, availableShells),
    tags: [],
    // When coming from the by-category create flow, the category is
    // pre-filled (a stored free-form NAME, same as every entity).
    category: initialCategory ?? "",
    // New commands default to non-elevated. Users can opt-in
    // explicitly with the checkbox.
    runAsAdmin: false,
    variables: [],
    timeoutSeconds: "",
    disableHints: false,
    outputSchema: undefined,
    envRows: [],
    workingDir: "",
    promptWorkingDir: false,
    // New commands run locally by default; the user opts into remote
    // execution explicitly via the "where to run" selector.
    target: { kind: "local" },
    promptSshPassword: false,
    // New commands are not API-exposed until the user opts in.
    apiEnabled: false,
    apiSlug: "",
    // New commands are not in the Explorer menu until the user opts in.
    explorerEnabled: false,
    explorerPathVariable: "",
    // New commands inherit the global sound settings until configured.
    sound: undefined,
  };
}

/**
 * Stable string projection of the form used for dirty detection. Excludes
 * fields that never reach the saved command or are not meaningful for
 * "has the user changed anything":
 *   - `disableHints`: editing-session preference, not persisted.
 *   - per-variable `rowId`: a random React key, not user data.
 *   - per-variable `nameTouched`: a transient interaction flag.
 * Everything else (including variable order and values) participates so a
 * genuine edit is detected. `JSON.stringify` of a fixed-shape object is a
 * cheap, order-stable comparison here.
 */
export function fingerprintForm(form: FormState): string {
  return JSON.stringify({
    name: form.name,
    description: form.description,
    script: form.script,
    shell: form.shell,
    tags: form.tags,
    category: form.category,
    runAsAdmin: form.runAsAdmin,
    timeoutSeconds: form.timeoutSeconds,
    outputSchema: form.outputSchema ?? null,
    variables: form.variables.map((v) => ({
      name: v.name,
      defaultValue: v.defaultValue,
      description: v.description,
      sensitive: v.sensitive,
      promptAtRuntime: v.promptAtRuntime,
    })),
    envRows: form.envRows.map((r) => ({ key: r.key, value: r.value })),
    workingDir: form.workingDir,
    promptWorkingDir: form.promptWorkingDir,
    target: form.target,
    promptSshPassword: form.promptSshPassword,
    apiEnabled: form.apiEnabled,
    apiSlug: form.apiSlug,
    explorerEnabled: form.explorerEnabled,
    explorerPathVariable: form.explorerPathVariable,
    sound: form.sound ?? null,
  });
}

function executionTargetOrDefault(
  value: unknown,
  fallback: FormState["target"],
): FormState["target"] {
  if (!isRecord(value)) return fallback;
  if (value.kind === "local" || value.kind === "remotePrompt") {
    return value as FormState["target"];
  }
  if (value.kind === "remote" && typeof value.alias === "string") {
    return { kind: "remote", alias: value.alias };
  }
  return fallback;
}

function outputSchemaOrDefault(
  value: unknown,
  fallback: OutputSchema | undefined,
): OutputSchema | undefined {
  if (!isRecord(value) || !Array.isArray(value.pipeline)) return fallback;
  return value as unknown as OutputSchema;
}

function soundOrDefault(
  value: unknown,
  fallback: EntitySoundConfig | undefined,
): EntitySoundConfig | undefined {
  if (!isRecord(value)) return fallback;
  return value as unknown as EntitySoundConfig;
}

/**
 * Restore a typed command form from a crash-safe draft. Unknown or corrupt
 * fields fall back to freshly-built defaults, so stale payload can never
 * crash the editor or restore a shell the backend no longer understands.
 */
export function restoreCommandForm(
  initial: FormState,
  payload: unknown,
): FormState {
  if (!isRecord(payload)) return initial;
  return {
    name: typeof payload.name === "string" ? payload.name : initial.name,
    description:
      typeof payload.description === "string"
        ? payload.description
        : initial.description,
    script: typeof payload.script === "string" ? payload.script : initial.script,
    shell:
      typeof payload.shell === "string" && isShell(payload.shell)
        ? payload.shell
        : initial.shell,
    tags: stringArrayOrDefault(payload, "tags"),
    category:
      typeof payload.category === "string" ? payload.category : initial.category,
    runAsAdmin:
      typeof payload.runAsAdmin === "boolean"
        ? payload.runAsAdmin
        : initial.runAsAdmin,
    variables: Array.isArray(payload.variables)
      ? payload.variables.flatMap((row) => {
          if (!isRecord(row)) return [];
          return [{
            rowId: makeRowId(),
            name: typeof row.name === "string" ? row.name : "",
            defaultValue:
              typeof row.defaultValue === "string" ? row.defaultValue : "",
            description:
              typeof row.description === "string" ? row.description : "",
            sensitive: row.sensitive === true,
            promptAtRuntime: row.promptAtRuntime === true,
            nameTouched: true,
          }];
        })
      : initial.variables,
    timeoutSeconds:
      typeof payload.timeoutSeconds === "string"
        ? payload.timeoutSeconds
        : initial.timeoutSeconds,
    disableHints:
      typeof payload.disableHints === "boolean"
        ? payload.disableHints
        : initial.disableHints,
    outputSchema: outputSchemaOrDefault(
      payload.outputSchema,
      initial.outputSchema,
    ),
    envRows: Array.isArray(payload.envRows)
      ? payload.envRows.flatMap((row) => {
          if (!isRecord(row)) return [];
          return [{
            rowId: makeRowId(),
            key: typeof row.key === "string" ? row.key : "",
            value: typeof row.value === "string" ? row.value : "",
          }];
        })
      : initial.envRows,
    workingDir:
      typeof payload.workingDir === "string"
        ? payload.workingDir
        : initial.workingDir,
    promptWorkingDir:
      typeof payload.promptWorkingDir === "boolean"
        ? payload.promptWorkingDir
        : initial.promptWorkingDir,
    target: executionTargetOrDefault(payload.target, initial.target),
    promptSshPassword:
      typeof payload.promptSshPassword === "boolean"
        ? payload.promptSshPassword
        : initial.promptSshPassword,
    apiEnabled:
      typeof payload.apiEnabled === "boolean"
        ? payload.apiEnabled
        : initial.apiEnabled,
    apiSlug:
      typeof payload.apiSlug === "string" ? payload.apiSlug : initial.apiSlug,
    explorerEnabled:
      typeof payload.explorerEnabled === "boolean"
        ? payload.explorerEnabled
        : initial.explorerEnabled,
    explorerPathVariable:
      typeof payload.explorerPathVariable === "string"
        ? payload.explorerPathVariable
        : initial.explorerPathVariable,
    sound: soundOrDefault(payload.sound, initial.sound),
  };
}
