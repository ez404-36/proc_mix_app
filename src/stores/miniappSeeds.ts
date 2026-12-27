import type {
  MiniAppWidget,
  PanelSize,
  StatusMapping,
  WidgetLayout,
} from "../types";
import type { Platform } from "../types/platform";
import type { NewMiniAppInput } from "./miniappStore";

function makeWidgetId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  return `w-${Math.random().toString(36).slice(2)}-${Date.now()}`;
}

/**
 * Per-platform script pair for a seed widget. Mirrors the `SeedScript` shape
 * used by the command seeds (`stores/seeds.ts`) so both seed builders express
 * "the correct script for this host OS" the same way.
 */
interface SeedScript {
  script: string;
  shell: "bash" | "zsh" | "powershell";
}

/**
 * Linux-only demo mini-app modelled on the `openvpn3` CLI. It exercises three
 * widget kinds — a polled status indicator, a status-backed toggle, and a path
 * artifact — while the cross-platform System Info panel below doubles as the
 * reference panel for the whole widget system.
 *
 * CLI syntax (verified against upstream openvpn3-linux, including LIVE
 * end-to-end testing of every command below against a real openvpn3 daemon —
 * not just documentation):
 *   - list sessions:  `openvpn3 sessions-list`
 *   - connect:        `openvpn3 session-start --config <path>`
 *   - disconnect:     `openvpn3 session-manage --config <path> --disconnect`
 *
 * CRITICAL, VERIFIED LIVE (this invalidated an earlier version of this
 * seed): `session-manage --config` matches the EXACT STRING passed to
 * `session-start --config`, byte for byte — it is NOT a "profile name"
 * derived from the file's basename, and it does NOT accept a basename-only
 * or extension-stripped form even when that happens to be a session's only
 * distinguishing token. `session-start --config "/etc/openvpn/bundled.ovpn"`
 * followed by `session-manage --config "bundled" --disconnect` FAILS with
 * "No sessions started with the configuration profile name was found" —
 * only `session-manage --config "/etc/openvpn/bundled.ovpn" --disconnect`
 * (the identical string) succeeds. So BOTH the Disconnect action and the
 * status probe below use `${configPath}` VERBATIM, never `basename`'d.
 *
 * Connect/Disconnect are a SINGLE status-backed `toggle` widget, not two
 * independent buttons. Two independent buttons let a user click Connect
 * again while already connected — ProcMix has no session dedup of its own
 * (see `docs/plans/plan-mini-prilozhenia-mini-apps-v-procmix.md`), so a
 * second click just fires a second, redundant `session-start`. A toggle
 * whose position is DERIVED from the real probed state cannot be clicked
 * "the wrong way": once connected it renders ON, and a click on an ON
 * switch always runs `offAction` (Disconnect), never `onAction` (Connect)
 * again — see `resolveToggleOnState` / `ToggleWidget.runToggle`.
 *
 * The status probe extracts each session's `Config name:` value from
 * `sessions-list` and compares it for EXACT EQUALITY against `${configPath}`
 * — never a substring/`grep` match — before that session's `Status:` line is
 * ever considered a candidate. This is the second, independent reason
 * `basename`-derived matching was wrong (the first being Disconnect above):
 * an EARLIER version of this probe used `grep "Config name:.*<fragment>"`,
 * where the trailing `.*` after ANY fragment — even the single character the
 * user is mid-typing, e.g. "b" — matches as a SUBSTRING of an unrelated
 * session's full config path (`/etc/openvpn/bundled.ovpn` contains "b"),
 * showing "Connected" for a config the user never even finished typing.
 * Exact-equality comparison (implemented in `awk`, matching the WHOLE
 * `Config name:` value after stripping the leading label and the
 * "(Config not available)" suffix openvpn3 appends when a profile was later
 * removed) closes that gap entirely: no possible `configPath` value can ever
 * partially match a DIFFERENT session's config path. This also matters when
 * the user has multiple mini-app panels open for different `.ovpn` files —
 * each panel's own exact-equality probe can only ever report on ITS OWN
 * session, never bleed into a different panel's.
 *
 * The probe must always `echo` SOMETHING and exit 0, never a bare non-zero
 * exit — a non-`"succeeded"` probe result is ALWAYS rendered as
 * `state: "error"` by `applyStatusMapping` regardless of the `StatusMapping`
 * rules (mapping rules only ever classify a SUCCESSFUL probe's output
 * string). So "no config selected" and "config selected but no matching
 * session" both `echo "Disconnected"` and exit 0 — mapped by a normal rule
 * to a neutral "Disconnected" label — rather than ever surfacing as the
 * generic, scary "Проверка статуса не удалась (failed)" error badge.
 *
 * The Connect/Disconnect actions and the status probe all reference
 * `${configPath}`, the NAME of the artifact widget below them. At run time
 * the runner routes the artifact's current value through
 * `RunOptions.variableValues`, and the widget layer synthesizes a
 * `VariableSpec` from the artifact so an empty/dropped value degrades to the
 * artifact's default instead of failing.
 *
 * The artifact's own `value` is therefore an EMPTY DEFAULT — never
 * `"${configPath}"`, which would be a self-reference that renders the literal
 * template into the script.
 *
 * The status mapping uses `matchMode: "contains"` against the script's own
 * emitted lines — no further script-side cleanup needed (the exact-equality
 * work happens inside the probe script itself, described above; the mapping
 * rules only ever see the WINNING line, never raw `sessions-list` text).
 */
function buildOpenvpn3Seed(): NewMiniAppInput {
  const statusMapping: StatusMapping = {
    mode: "mapped",
    rules: [
      {
        match: "Client connected",
        matchMode: "contains",
        label: "Connected",
        color: "var(--color-success)",
      },
      {
        match: "Client connecting",
        matchMode: "contains",
        label: "Connecting",
        color: "var(--app-color-edit)",
      },
      {
        match: "Client reconnect",
        matchMode: "contains",
        label: "Reconnecting",
        color: "var(--app-color-edit)",
      },
      {
        match: "Client authentication failed",
        matchMode: "contains",
        label: "Auth failed",
        color: "var(--color-danger)",
      },
      {
        // Emitted by the status script itself (see below) whenever no
        // config is selected yet, or the selected config has no matching
        // session in `sessions-list` — the ordinary "not connected" state,
        // not a probe failure. Matched LAST so a real openvpn3 status line
        // that happens to also contain this word (unlikely, but the rule
        // order is the tie-breaker) never shadows it.
        match: "Disconnected",
        matchMode: "contains",
        label: "Disconnected",
        color: "var(--color-text-muted)",
      },
    ],
  };
  // The status probe openvpn3 CLI invocation shared by the status widget and
  // the toggle's own status source (see the seed doc comment above for the
  // full rationale). Exits early with "Disconnected" when no config is
  // selected; otherwise scans `sessions-list` for a session whose
  // `Config name:` value is EXACTLY `${configPath}` (never a substring
  // match) and prints that session's `Status:` line, falling back to
  // "Disconnected" when none matches. Always echoes something and exits 0.
  const statusScript =
    'cfg="${configPath}"; [ -z "$cfg" ] && { echo "Disconnected"; exit 0; }; ' +
    'result="$(openvpn3 sessions-list 2>&1 | awk -v want="$cfg" \'' +
    '/Config name:/{line=$0; sub(/^[^:]*:[ \\t]*/,"",line); ' +
    'sub(/[ \\t]*\\(Config not available\\)[ \\t]*$/,"",line); ' +
    'sub(/[ \\t]+$/,"",line); matched=(line==want)?1:0; next} ' +
    'matched && /Status:/{print; matched=0}\')"; ' +
    '[ -z "$result" ] && echo "Disconnected" || echo "$result"';
  const widgets: MiniAppWidget[] = [
    {
      id: makeWidgetId(),
      kind: "status",
      layout: { x: 16, y: 16, w: 268, h: 72 },
      label: "Connection Status",
      source: { kind: "inline", script: statusScript },
      intervalMs: 10000,
      mapping: statusMapping,
    },
    {
      id: makeWidgetId(),
      kind: "toggle",
      // h:56 — the editor's per-kind minimum for button/toggle widgets; a
      // `.toggle-switch` inside the card's `.miniapp-widget--button` padding
      // needs at least ~48-56px to avoid visually clipping against the
      // card's rounded corners (see `MIN_WIDGET_H_BY_KIND` in
      // `MiniAppEditor.tsx`).
      layout: { x: 16, y: 100, w: 268, h: 56 },
      label: "VPN Connection",
      onAction: {
        kind: "inline",
        name: "Connect",
        script: 'openvpn3 session-start --config "${configPath}"',
      },
      offAction: {
        kind: "inline",
        name: "Disconnect",
        // Passes `${configPath}` VERBATIM — `session-manage --config`
        // requires the EXACT string given to `session-start --config`, not
        // a basename/profile-name derivation. See the seed doc comment above
        // (verified live against a real openvpn3 daemon).
        script: 'openvpn3 session-manage --config "${configPath}" --disconnect',
      },
      status: {
        source: { kind: "inline", script: statusScript },
        intervalMs: 10000,
        mapping: statusMapping,
        onValue: "Connected",
      },
    },
    {
      id: makeWidgetId(),
      kind: "artifact",
      layout: { x: 16, y: 168, w: 268, h: 56 },
      name: "configPath",
      label: "Config File (.ovpn)",
      // Empty default: the user picks a real `.ovpn` file with Browse. An
      // empty value substitutes as an empty string rather than erroring.
      value: "",
      variant: "path",
      persist: true,
    },
  ];

  return {
    name: "OpenVPN3 Control Panel",
    nameKey: "miniapps.seeds.openvpn3.name",
    description:
      "Manage OpenVPN3 connections with status, connect, and disconnect",
    descriptionKey: "miniapps.seeds.openvpn3.description",
    icon: "🌐",
    widgets,
    tags: ["network", "vpn", "seed"],
    favorite: false,
    os: ["linux"],
    // Compact panel sized to fit the 3 widgets (status 268×72 at 16,16;
    // toggle 268×56 at y=100; artifact 268×56 at y=168 → bottom 224) with the
    // same ~16px margin the panel always had.
    panelSize: { w: 320, h: 240 },
  };
}

/** Uptime probe per platform for the cross-platform System Info seed. */
const UPTIME_SCRIPTS: Record<Platform, SeedScript> = {
  linux: { script: "uptime -p", shell: "bash" },
  macos: { script: "uptime", shell: "zsh" },
  windows: {
    script:
      "(Get-Date) - (Get-CimInstance Win32_OperatingSystem).LastBootUpTime | " +
      "ForEach-Object { \"up {0} days {1} hours\" -f $_.Days, $_.Hours }",
    shell: "powershell",
  },
};

/**
 * Instantaneous CPU load probe per platform, normalized to a single "NN%
 * busy" line so the gauge/sparkline widgets can extract the number regardless
 * of host OS. Polled every 5s (much shorter than the other probes) since
 * load is only useful as a near-real-time reading.
 *
 *   - linux:   `top -bn1` prints one `%Cpu(s):` summary line with user (2nd
 *              field) and system (4th field) percentages; busy = their sum.
 *   - macos:   `top -l 1 -n 0` prints a `CPU usage: NN% user, NN% sys, NN%
 *              idle` line with no process rows (`-n 0`); busy = 100 - idle
 *              (field 7, trailing `%` stripped).
 *   - windows: `Win32_Processor.LoadPercentage` is already the OS's own
 *              busy-percent per logical processor; averaged across all of
 *              them for one whole-machine figure.
 */
const CPU_LOAD_SCRIPTS: Record<Platform, SeedScript> = {
  linux: {
    script: "top -bn1 | awk '/^%Cpu/ {printf \"%.0f%% busy\\n\", $2+$4}'",
    shell: "bash",
  },
  macos: {
    script:
      "top -l 1 -n 0 | awk '/CPU usage/ {gsub(\"%\", \"\", $7); " +
      'printf "%.0f%% busy\\n", 100-$7}\'',
    shell: "zsh",
  },
  windows: {
    script:
      "Get-CimInstance Win32_Processor | " +
      "Measure-Object -Property LoadPercentage -Average | " +
      'ForEach-Object { "{0:N0}% busy" -f $_.Average }',
    shell: "powershell",
  },
};

/**
 * Threshold-aware CPU status probe per platform: compares the CURRENT load
 * against the panel's `${threshold}` slider value (a self-storing slider is
 * routed through `RunOptions.variableValues` and substituted by
 * `core/parser.rs` — the same channel the openvpn3 panel uses for
 * `${configPath}`). The script ALWAYS echoes exactly one token and exits 0:
 * a probe failure would render as the generic error badge, while "Normal" /
 * "High" are classified by the widget's mapped rules (and the "High"
 * transition drives the notify rule).
 */
const CPU_STATUS_SCRIPTS: Record<Platform, SeedScript> = {
  linux: {
    script:
      "load=$(top -bn1 | awk '/^%Cpu/ {printf \"%.0f\", $2+$4}'); " +
      '[ -z "$load" ] && load=0; ' +
      'if [ "$load" -ge "${threshold}" ]; then echo High; else echo Normal; fi',
    shell: "bash",
  },
  macos: {
    script:
      "load=$(top -l 1 -n 0 | awk '/CPU usage/ {gsub(\"%\",\"\",$7); " +
      'printf "%.0f", 100-$7}\'); ' +
      '[ -z "$load" ] && load=0; ' +
      'if [ "$load" -ge "${threshold}" ]; then echo High; else echo Normal; fi',
    shell: "zsh",
  },
  windows: {
    script:
      "$load = (Get-CimInstance Win32_Processor | " +
      "Measure-Object -Property LoadPercentage -Average).Average; " +
      'if ([int]$load -ge ${threshold}) { "High" } else { "Normal" }',
    shell: "powershell",
  },
};

/**
 * Memory pressure as a single "NN% busy" number (used/total), so the second
 * gauge renders on the same 0-100 scale as CPU on every platform.
 *
 *   - linux:   `/proc/meminfo` — busy = total minus MemAvailable, which
 *              discounts reclaimable caches the way a human expects. The
 *              kernel file is read DIRECTLY: `free` localises its header
 *              under the session locale and breaks /Mem:/ awk anchors.
 *   - macos:   `vm_stat` (no deprecated helper needed) — pages are summed
 *              with the reported page size; "busy" = active + wired +
 *              compressor over the accounted total.
 *   - windows: `Win32_OperatingSystem` total/visible-free ratio.
 */
const MEMORY_PERCENT_SCRIPTS: Record<Platform, SeedScript> = {
  linux: {
    // /proc/meminfo, NOT `free`: procps localises its header under the
    // session locale (ru_RU prints "Память:", not "Mem:"), which silently
    // empties an /Mem:/-anchored awk. Kernel node names are locale-free.
    script:
      "awk '/MemTotal/ {t=$2} /MemAvailable/ {a=$2} " +
      "END {printf \"%.0f%% busy\", (t-a)*100/t}' /proc/meminfo",
    shell: "bash",
  },
  macos: {
    script:
      "vm_stat | awk '/page size/ {ps=$8} " +
      "/Pages free/ {free=$3+0} /Pages active/ {act=$3+0} " +
      "/Pages inactive/ {inact=$3+0} /Pages wired down/ {wired=$4+0} " +
      "/Pages occupied by compressor/ {comp=$5+0} " +
      "END {total=free+act+inact+wired+comp; " +
      'printf "%.0f%% busy", (act+wired+comp)*100/total}\'',
    shell: "zsh",
  },
  windows: {
    script:
      "Get-CimInstance Win32_OperatingSystem | ForEach-Object { " +
      '"{0:N0}% busy" -f (100 * ($_.TotalVisibleMemorySize - ' +
      "$_.FreePhysicalMemory) / $_.TotalVisibleMemorySize) }",
    shell: "powershell",
  },
};

/**
 * Threshold-aware memory status probe: the SAME `${threshold}` slider that
 * guards CPU classifies RAM pressure too, so one deliberately chosen limit
 * controls the whole dashboard. The raw echo stays exactly Normal/High (the
 * same semantic contract as CPU); only the display labels are localized.
 */
const MEMORY_STATUS_SCRIPTS: Record<Platform, SeedScript> = {
  linux: {
    script:
      "load=$(awk '/MemTotal/ {t=$2} /MemAvailable/ {a=$2} " +
      'END {printf "%.0f", (t-a)*100/t}\' /proc/meminfo); ' +
      '[ -z "$load" ] && load=0; ' +
      'if [ "$load" -ge "${threshold}" ]; then echo High; else echo Normal; fi',
    shell: "bash",
  },
  macos: {
    script:
      "load=$(vm_stat | awk '/page size/ {ps=$8} " +
      "/Pages free/ {free=$3+0} /Pages active/ {act=$3+0} " +
      "/Pages inactive/ {inact=$3+0} /Pages wired down/ {wired=$4+0} " +
      "/Pages occupied by compressor/ {comp=$5+0} " +
      "END {total=free+act+inact+wired+comp; " +
      'printf "%.0f", (act+wired+comp)*100/total}\'); ' +
      '[ -z "$load" ] && load=0; ' +
      'if [ "$load" -ge "${threshold}" ]; then echo High; else echo Normal; fi',
    shell: "zsh",
  },
  windows: {
    script:
      "$load = (Get-CimInstance Win32_OperatingSystem | ForEach-Object { " +
      "(100 * ($_.TotalVisibleMemorySize - $_.FreePhysicalMemory) / " +
      "$_.TotalVisibleMemorySize) }); " +
      'if ([int]$load -ge ${threshold}) { "High" } else { "Normal" }',
    shell: "powershell",
  },
};

/**
 * The RAM counterpart of the CPU process log: timestamped lines for the
 * `${topRamCount}` largest-resident-set processes, each with its RSS in GiB and
 * PID.
 * The same pause marker and native `pausesPollingOf` wiring used by the CPU
 * and connectivity logs control this feed, so "Log recording" pauses all
 * event-like output at once. All variants are read-only and exit 0.
 */
const MEMORY_LOG_SCRIPTS: Record<Platform, SeedScript> = {
  linux: {
    script:
      "[ -e /tmp/procmix-systeminfo-log-pause ] && exit 0; " +
      'ts=$(date +%H:%M:%S); ps axo pid=,rss=,comm= --sort=-rss | head -n "${topRamCount}" | ' +
      'while read -r pid rss comm; do ' +
      'name=$(ps -p "$pid" -o args= 2>/dev/null | awk \'{print $1}\' | awk -F/ \'{print $NF}\'); ' +
      '[ -z "$name" ] && name="$comm"; ' +
      'rss=$(awk -v kib="$rss" \'BEGIN {printf "%.1f", kib/1048576}\'); ' +
      'printf \'%s  %s GiB %s (PID %s)\\n\' "$ts" "$rss" "$name" "$pid"; done',
    shell: "bash",
  },
  macos: {
    script:
      "[ -e /tmp/procmix-systeminfo-log-pause ] && exit 0; " +
      'ts=$(date +%H:%M:%S); ps axo pid,rss,comm -m | tail -n +2 | head -n "${topRamCount}" | ' +
      'while IFS=\' \' read -r pid rss comm; do ' +
      'name=$(ps -p "$pid" -o args= 2>/dev/null | awk \'{print $1}\' | awk -F/ \'{print $NF}\'); ' +
      '[ -z "$name" ] && name="$comm"; ' +
      'rss=$(awk -v kib="$rss" \'BEGIN {printf "%.1f", kib/1048576}\'); ' +
      'printf \'%s  %s GiB %s (PID %s)\\n\' "$ts" "$rss" "$name" "$pid"; done',
    shell: "zsh",
  },
  windows: {
    script:
      "if (Test-Path \"$env:TEMP\\procmix-systeminfo-log-pause\") { exit 0 }; " +
      "$ts = Get-Date -Format 'HH:mm:ss'; " +
      "Get-Process | Sort-Object WorkingSet64 -Descending | " +
      "Select-Object -First ${topRamCount} | ForEach-Object { " +
      '"{0}  {1:N1} GiB {2} (PID {3})" -f $ts, ' +
      "($_.WorkingSet64 / 1GB), $_.ProcessName, $_.Id }",
    shell: "powershell",
  },
};

/**
 * Disk listing normalised to `mount|size|used|use%` lines with a `|`
 * delimiter, so ONE fixed column set renders the table on every platform
 * (raw `df` column counts differ per OS). Read-only pseudo-filesystems are
 * filtered out to keep the table about real storage.
 */
const DISK_TABLE_SCRIPTS: Record<Platform, SeedScript> = {
  linux: {
    script:
      "df -hP -x tmpfs -x devtmpfs -x squashfs -x efivarfs -x overlay | " +
      "awk 'NR>1 {sub(/%/, \"\", $5); " +
      'printf "%s|%s|%s|%s%%\\n", $6, $2, $3, $5}\'',
    shell: "bash",
  },
  macos: {
    script:
      "df -h | awk 'NR>1 && $1 !~ /^map/ {gsub(/%/,\"\",$5); " +
      'printf "%s|%s|%s|%s%%\\n", $9, $2, $3, $5}\'',
    shell: "zsh",
  },
  windows: {
    script:
      'Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | ' +
      "Where-Object { $_.Size -gt 0 } | ForEach-Object { " +
      '"{0}|{1:N0}|{2:N0}|{3:N0}%" -f $_.DeviceID, ($_.Size/1GB), ' +
      "(($_.Size-$_.FreeSpace)/1GB), " +
      "(100*($_.Size-$_.FreeSpace)/$_.Size) }",
    shell: "powershell",
  },
};

/**
 * `${topCpuCount}` `HH:MM:SS  ...` process lines per poll for the process log —
 * the top CPU consumers at that moment, i.e. information the CPU trend chart
 * cannot show. While the pause marker file EXISTS the script emits NOTHING
 * (an empty output is silently skipped by the log renderer) — that marker is
 * what the "Log recording" toggle below manages, so the switch really
 * controls this feed. The marker lives in a fixed per-platform temp location
 * and both script families (log + toggle) agree on it by construction: each
 * platform only ever receives its own variant.
 */
/**
 * `${topCpuCount}` lines per poll: the heaviest processes RIGHT NOW, with LIVE
 * %CPU (the second `top` frame; the first frame only carries since-boot
 * averages), full executable name and PID:
 * "HH:MM:SS  99.0% yandex_browser (PID 820598)".
 *
 * The name is RESOLVED via `ps -p PID -o args=` (basename of the executable)
 * because the kernel's comm field is capped at 15 characters — raw top/ps
 * output would show truncated names with a "+" suffix ("yandex_+",
 * "WebKitW+"). If the leader exits before the name can be resolved, the
 * line is skipped. The pause marker + toggle pause behave like the other
 * logs; the scripts ALWAYS exit 0.
 */
/**
 * `${topCpuCount}` lines per poll: the heaviest processes RIGHT NOW, with
 * instantaneous %CPU from a live `top`/`ps` sample, PID and full executable
 * name. Emitted even
 * when idle ("0.0% codex") so the log reads as a steady heartbeat. While the
 * pause marker exists, the script emits NOTHING (the log renderer skips
 * empty output) \u2014 the same marker the recording toggle manages.
 */
/**
 * `${topCpuCount}` lines per poll: the heaviest processes RIGHT NOW, with
 * instantaneous %CPU from a live `top`/`ps` sample, PID and full executable
 * name. Emitted even
 * when idle ("0.0% codex") so the log reads as a steady heartbeat. While the
 * pause marker exists, the script emits NOTHING (the log renderer skips
 * empty output) — the same marker the recording toggle manages.
 */
/**
 * `${topCpuCount}` lines per poll: the heaviest processes RIGHT NOW, with PID
 * and full executable name (resolved via `ps -p PID -o args=` because kernel
 * comm truncates at 15 characters, producing truncated names like "MainThr+").
 * Emitted even when idle ("0.0% codex") so the log reads as a steady
 * heartbeat. While the pause marker exists, the script emits NOTHING (the
 * log renderer skips empty output).
 */
const PROCESS_LOG_SCRIPTS = (
  lang: SeedLanguage,
): Record<Platform, SeedScript> => {
  void lang;
  return {
    linux: {
      script:
        '[ -e /tmp/procmix-systeminfo-log-pause ] && exit 0; ts=$(date +%H:%M:%S); LC_ALL=C top -bn2 -d 1 | awk \'/^[[:space:]]*top -/ {n++; next} n == 2 && $1 ~ /^[0-9]+$/ {print $1, $9, $12}\' | head -n "${topCpuCount}" | while read -r pid cpu comm; do name=$(ps -p "$pid" -o args= 2>/dev/null | awk \'{print $1}\' | awk -F/ \'{print $NF}\'); [ -z "$name" ] && name="$comm"; printf \'%s  %s%% %s (PID %s)\\n\' "$ts" "$cpu" "$name" "$pid"; done',
      shell: "bash",
    },
    macos: {
      script:
        '[ -e /tmp/procmix-systeminfo-log-pause ] && exit 0; ts=$(date +%H:%M:%S); ps axo pid,pcpu,comm -r | tail -n +2 | head -n "${topCpuCount}" | while IFS=\' \' read -r pid cpu comm; do name=$(ps -p "$pid" -o args= 2>/dev/null | awk \'{print $1}\' | awk -F/ \'{print $NF}\'); [ -z "$name" ] && name="$comm"; printf \'%s  %s%% %s (PID %s)\\n\' "$ts" "$cpu" "$name" "$pid"; done',
      shell: "zsh",
    },
    windows: {
      script:
        'if (Test-Path "$env:TEMP\\procmix-systeminfo-log-pause") { exit 0 }; ' +
        "$ts = Get-Date -Format 'HH:mm:ss'; " +
        "Get-Process | Sort-Object CPU -Descending | Select-Object -First ${topCpuCount} | " +
        'ForEach-Object { "{0}  leader: {1} ({2:N0}s cpu, PID {3})" -f ' +
        "$ts, $_.ProcessName, $_.CPU, $_.Id }",
      shell: "powershell",
    },
  };

};

/**
 * One line per poll — but ONLY when something noteworthy happens:
 *   - first failed poll of a gap → "HH:MM:SS  GAP #N — <targets> unreachable"
 *     (N is a RUNNING counter persisted in a temp file, so the number
 *     survives panel reopenings exactly like the pause marker does);
 *   - ongoing gap → silence (no per-tick spam);
 *   - first successful poll after a gap → "HH:MM:SS  connection restored
 *     (downtime ~N s)" — the duration is poll-granular (±interval).
 *
 * Detection: TWO independent targets must BOTH fail before a gap is
 * declared — a single destination dropping ICMP (rate-limiting, routing)
 * is not "no internet". Only exit codes are read, never localized output.
 * The scripts ALWAYS exit 0 with either a line or silence (the log-viewer
 * appends only settled, non-empty output).
 */
function netGapLogScripts(
  lang: SeedLanguage,
): Record<Platform, SeedScript> {
  const L = (en: string, ru: string): string =>
    normalizeSeedLanguage(lang) === "ru" ? ru : en;
  return {
    linux: {
      script:
        '[ -e /tmp/procmix-systeminfo-log-pause ] && exit 0; ' +
        "cf=/tmp/procmix-net-gap-count; sf=/tmp/procmix-net-gap-since; " +
        "ping -n -c 1 -W 2 8.8.8.8 >/dev/null 2>&1; d1=$?; " +
        "ping -n -c 1 -W 2 1.1.1.1 >/dev/null 2>&1; d2=$?; " +
        'if [ "$d1" = 0 ] || [ "$d2" = 0 ]; then ' +
        'if [ -f "$sf" ]; then start=$(cat "$sf"); now=$(date +%s); ' +
        'rm -f "$sf"; echo "$(date +%H:%M:%S)  ' +
        L("connection restored (downtime ~", "связь восстановлена (простой ~") +
        '$((now-start)) ' +
        L("s)", "с)") +
        '"; fi; exit 0; fi; ' +
        'if [ -f "$sf" ]; then exit 0; fi; ' +
        "date +%s > \"$sf\"; " +
        'n=$(cat "$cf" 2>/dev/null); [ -z "$n" ] && n=0; n=$((n+1)); echo "$n" > "$cf"; ' +
        'echo "$(date +%H:%M:%S)  ' +
        L("GAP", "РАЗРЫВ") +
        ' #$n \u2014 8.8.8.8 / 1.1.1.1 ' +
        L("unreachable", "недоступны") +
        '"',
      shell: "bash",
    },
    macos: {
      // BSD ping: `-t 2` is the total timeout in seconds (Linux `-t` is TTL,
      // hence the per-platform scripts).
      script:
        '[ -e /tmp/procmix-systeminfo-log-pause ] && exit 0; ' +
        "cf=/tmp/procmix-net-gap-count; sf=/tmp/procmix-net-gap-since; " +
        "ping -n -c 1 -t 2 8.8.8.8 >/dev/null 2>&1; d1=$?; " +
        "ping -n -c 1 -t 2 1.1.1.1 >/dev/null 2>&1; d2=$?; " +
        'if [ "$d1" = 0 ] || [ "$d2" = 0 ]; then ' +
        'if [ -f "$sf" ]; then start=$(cat "$sf"); now=$(date +%s); ' +
        'rm -f "$sf"; echo "$(date +%H:%M:%S)  ' +
        L("connection restored (downtime ~", "связь восстановлена (простой ~") +
        '$((now-start)) ' +
        L("s)", "с)") +
        '"; fi; exit 0; fi; ' +
        'if [ -f "$sf" ]; then exit 0; fi; ' +
        "date +%s > \"$sf\"; " +
        'n=$(cat "$cf" 2>/dev/null); [ -z "$n" ] && n=0; n=$((n+1)); echo "$n" > "$cf"; ' +
        'echo "$(date +%H:%M:%S)  ' +
        L("GAP", "РАЗРЫВ") +
        ' #$n \u2014 8.8.8.8 / 1.1.1.1 ' +
        L("unreachable", "недоступны") +
        '"',
      shell: "zsh",
    },
    windows: {
      script:
        'if (Test-Path "$env:TEMP\\procmix-systeminfo-log-pause") { exit 0 }; ' +
        '$cf = "$env:TEMP\\procmix-net-gap-count"; ' +
        '$sf = "$env:TEMP\\procmix-net-gap-since"; ' +
        "ping -n 1 -w 1500 8.8.8.8 | Out-Null; $d1 = $LASTEXITCODE -ne 0; " +
        "ping -n 1 -w 1500 1.1.1.1 | Out-Null; $d2 = $LASTEXITCODE -ne 0; " +
        "if (-not $d1 -or -not $d2) { " +
        "if (Test-Path $sf) { " +
        '$dur = [int]((Get-Date) - [datetime](Get-Content $sf)).TotalSeconds; ' +
        "Remove-Item $sf -ErrorAction SilentlyContinue; " +
        '"{0:HH:mm:ss}  ' +
        L("connection restored (downtime ~", "связь восстановлена (простой ~") +
        '{1} ' +
        L("s)", "с)") +
        '" -f (Get-Date), $dur ' +
        "} exit 0 }; " +
        "if (Test-Path $sf) { exit 0 }; " +
        'Set-Content $sf (Get-Date).ToString("o"); ' +
        "$n = 1; if (Test-Path $cf) { $n = 1 + [int](Get-Content $cf) }; " +
        'Set-Content $cf $n; ' +
        '"{0:HH:mm:ss}  ' +
        L("GAP", "РАЗРЫВ") +
        ' #{1} \u2014 8.8.8.8 / 1.1.1.1 ' +
        L("unreachable", "недоступны") +
        '" -f (Get-Date), $n',
      shell: "powershell",
    },
  };
}

/** Toggle status probe: "Recording" unless the pause marker exists. */
const LOG_TOGGLE_STATUS_SCRIPTS: Record<Platform, SeedScript> = {
  linux: {
    script:
      "[ -e /tmp/procmix-systeminfo-log-pause ] && echo Paused || echo Recording",
    shell: "bash",
  },
  macos: {
    script:
      "[ -e /tmp/procmix-systeminfo-log-pause ] && echo Paused || echo Recording",
    shell: "zsh",
  },
  windows: {
    script:
      'if (Test-Path "$env:TEMP\\procmix-systeminfo-log-pause") ' +
      '{ "Paused" } else { "Recording" }',
    shell: "powershell",
  },
};

/** Toggle ON action: remove the pause marker (resume the process log). */
const LOG_RESUME_SCRIPTS: Record<Platform, SeedScript> = {
  linux: { script: "rm -f /tmp/procmix-systeminfo-log-pause", shell: "bash" },
  macos: { script: "rm -f /tmp/procmix-systeminfo-log-pause", shell: "zsh" },
  windows: {
    script:
      'Remove-Item "$env:TEMP\\procmix-systeminfo-log-pause" ' +
      "-ErrorAction SilentlyContinue",
    shell: "powershell",
  },
};

/** Toggle OFF action: create the pause marker (pause the process log). */
const LOG_PAUSE_SCRIPTS: Record<Platform, SeedScript> = {
  linux: {
    script: "touch /tmp/procmix-systeminfo-log-pause",
    shell: "bash",
  },
  macos: {
    script: "touch /tmp/procmix-systeminfo-log-pause",
    shell: "zsh",
  },
  windows: {
    script:
      'New-Item -ItemType File "$env:TEMP\\procmix-systeminfo-log-pause" ' +
      "-Force | Out-Null",
    shell: "powershell",
  },
};

/**
 * Cross-platform dashboard seed: live uptime, CPU and memory indicators,
 * a polled disk table, and toggle-paused process/connectivity logs.
 *
 * The couplings are the point (each one is a real feature, not a gimmick):
 *   - slider `${threshold}` → CPU- and memory-load status probes, their
 *     notify rules, and the dynamic hint text;
 *   - toggle ↔ CPU / RAM / connectivity logs (the marker file the switch
 *     probes is the exact marker every log script honours — a status-backed
 *     toggle whose OFF state has a real effect);
 * Every script is read-only (the only writes are the pause marker in the
 * platform's temp dir), needs no elevation, and always exits 0 with
 * meaningful output.
 */
function buildSystemInfoSeed(
  platform: Platform,
  lang: SeedLanguage = "en",
): NewMiniAppInput {
  // Label selector: EN literal / RU literal. SEMANTIC strings are NEVER
  // localized — option VALUES (cpu/mem/disk/short/full), mapping MATCH
  // tokens ("Normal"/"High"/"Recording"/"Paused" — they must equal the
  // scripts' raw echoes), onValue, artifact/value-widget names, column
  // `name`s and ${threshold}-style references all stay language-neutral;
  // only what the user READS is translated.
  const L = (en: string, ru: string): string =>
    normalizeSeedLanguage(lang) === "ru" ? ru : en;
  const uptime = UPTIME_SCRIPTS[platform];
  const cpuLoad = CPU_LOAD_SCRIPTS[platform];
  const cpuStatus = CPU_STATUS_SCRIPTS[platform];
  const memPercent = MEMORY_PERCENT_SCRIPTS[platform];
  const memStatus = MEMORY_STATUS_SCRIPTS[platform];
  const diskTable = DISK_TABLE_SCRIPTS[platform];
  const processLog = PROCESS_LOG_SCRIPTS(lang)[platform];
  const memoryLog = MEMORY_LOG_SCRIPTS[platform];
  const netGapLog = netGapLogScripts(lang);
  const logStatus = LOG_TOGGLE_STATUS_SCRIPTS[platform];
  const logResume = LOG_RESUME_SCRIPTS[platform];
  const logPause = LOG_PAUSE_SCRIPTS[platform];
  // Each process feed gets its own self-storing count variable, so CPU and
  // RAM can show different depths independently (and validation does not
  // treat the two controls as duplicate value names).
  const topProcessCountOptions = [
    { value: "3", label: L("Top 3", "Топ-3") },
    { value: "5", label: L("Top 5", "Топ-5") },
    { value: "10", label: L("Top 10", "Топ-10") },
  ];
  const topProcessCountSelect = (
    name: string,
    label: string,
    layout: WidgetLayout,
  ): MiniAppWidget => ({
    id: makeWidgetId(),
    kind: "select",
    layout,
    label,
    name,
    defaultValue: "3",
    options: topProcessCountOptions,
  });
  const cpuTopCountWidget = topProcessCountSelect(
    "topCpuCount",
    L("Top processes by CPU", "Топ процессов CPU"),
    // The raw canvas keeps these controls out of the legacy stacked layout;
    // the tab layouts below place them beside their corresponding feeds.
    { x: 16, y: 848, w: 368, h: 48 },
  );
  const ramTopCountWidget = topProcessCountSelect(
    "topRamCount",
    L("Top processes by RAM", "Топ процессов RAM"),
    { x: 16, y: 904, w: 368, h: 48 },
  );
  // The readings-log widget is constructed FIRST so the toggle below can
  // wire `pausesPollingOf` to its concrete id.
  const netGapLogWidget: MiniAppWidget = {
    id: makeWidgetId(),
    kind: "log-viewer",
    layout: { x: 16, y: 656, w: 368, h: 120 },
    label: L("Connection gaps", "Разрывы связи"),
    // Event log for internet outages: a line per GAP (timestamp + running
    // counter) and a line when the connection is RESTORED (with the
    // downtime estimate). Silence = connection healthy. Paused together
    // with the process log by the toggle below.
    source: {
      kind: "inline",
      script: netGapLog[platform].script,
      shell: netGapLog[platform].shell,
    },
    intervalMs: 10000,
    maxLines: 50,
    autoScroll: true,
  };
  const processLogWidget: MiniAppWidget = {
    id: makeWidgetId(),
    kind: "log-viewer",
    layout: { x: 16, y: 408, w: 368, h: 120 },
    label: L("Top process log", "Топ-процесс по CPU"),
    // Each poll appends `${topCpuCount}` timestamped process lines. TWO layers
    // of pause control work together: the toggle below
    // natively pauses this widget's polling while it is OFF
    // (`pausesPollingOf`), and the script ALSO honours the marker file the
    // toggle writes — belt and suspenders, and the marker is what keeps the
    // switch's own position truthful across sessions.
    source: {
      kind: "inline",
      script: processLog.script,
      shell: processLog.shell,
    },
    intervalMs: 30000,
    maxLines: 120,
    autoScroll: true,
  };
  const memoryLogWidget: MiniAppWidget = {
    id: makeWidgetId(),
    kind: "log-viewer",
    layout: { x: 16, y: 536, w: 368, h: 120 },
    label: L("Top process by memory", "Топ-процесс по памяти"),
    // `${topRamCount}` lines per poll for the largest resident processes. The
    // same pause marker and native toggle wiring govern it, the CPU process
    // log, and the connectivity log, so one switch controls all event-like
    // feeds.
    source: {
      kind: "inline",
      script: memoryLog.script,
      shell: memoryLog.shell,
    },
    intervalMs: 30000,
    maxLines: 120,
    autoScroll: true,
  };
  const widgets: MiniAppWidget[] = [
    // ── Live indicators (row 1-3): uptime, threshold-aware load status,
    // CPU/memory gauges, and the CPU trend. ──
    {
      id: makeWidgetId(),
      kind: "status",
      layout: { x: 16, y: 16, w: 112, h: 48 },
      label: L("Uptime", "Время работы"),
      source: { kind: "inline", script: uptime.script, shell: uptime.shell },
      intervalMs: 60000,
      mapping: { mode: "raw" },
    },
    {
      id: makeWidgetId(),
      // Threshold-aware load STATUS: the probe compares the live load with
      // the panel's `${threshold}` slider and emits exactly High/Normal;
      // the mapping colours the badge and the notify rule turns the
      // Normal→High TRANSITION into a system notification (W5).
      kind: "status",
      layout: { x: 136, y: 16, w: 128, h: 48 },
      label: L("CPU load", "Загрузка CPU"),
      source: {
        kind: "inline",
        script: cpuStatus.script,
        shell: cpuStatus.shell,
      },
      intervalMs: 10000,
      mapping: {
        mode: "mapped",
        rules: [
          {
            match: "Normal",
            label: L("Normal", "Норма"),
            color: "var(--color-success)",
          },
          {
            match: "High",
            label: L("High load", "Высокая"),
            color: "var(--color-danger)",
          },
        ],
      },
      notify: {
        rules: [{ match: "High" }],
        title: L("High CPU load", "Высокая нагрузка CPU"),
        body: L(
          "CPU load is at or above ${threshold}%",
          "Загрузка CPU достигла порога ${threshold}%",
        ),
      },
    },
    {
      id: makeWidgetId(),
      // The RAM counterpart gets the same threshold-aware status +
      // notification contract; `${threshold}` remains a dashboard-wide limit.
      kind: "status",
      layout: { x: 272, y: 16, w: 112, h: 48 },
      label: L("Memory load", "Загрузка RAM"),
      source: {
        kind: "inline",
        script: memStatus.script,
        shell: memStatus.shell,
      },
      intervalMs: 10000,
      mapping: {
        mode: "mapped",
        rules: [
          {
            match: "Normal",
            label: L("Normal", "Норма"),
            color: "var(--color-success)",
          },
          {
            match: "High",
            label: L("High load", "Высокая"),
            color: "var(--color-danger)",
          },
        ],
      },
      notify: {
        rules: [{ match: "High" }],
        title: L("High memory load", "Высокая загрузка RAM"),
        body: L(
          "Memory load is at or above ${threshold}%",
          "Загрузка RAM достигла порога ${threshold}%",
        ),
      },
    },
    ramTopCountWidget,
    {
      id: makeWidgetId(),
      kind: "gauge",
      layout: { x: 16, y: 72, w: 176, h: 64 },
      label: L("CPU load", "Загрузка CPU"),
      // The W2 showcase: a gauge with threshold bands, wired to the same
      // per-platform probe the old status-only version used.
      source: {
        kind: "inline",
        script: cpuLoad.script,
        shell: cpuLoad.shell,
      },
      intervalMs: 5000,
      mapping: {
        mode: "numeric",
        // The danger band follows the panel's `${threshold}` slider LIVE
        // (fromVariable), so the gauge goes red at exactly the threshold
        // the user chose; the caution band stays a fixed 60%.
        numericThresholds: [
          { from: 85, fromVariable: "threshold", color: "var(--color-danger)" },
          { from: 60, color: "var(--app-color-edit)" },
        ],
      },
      min: 0,
      max: 100,
      unit: "%",
    },
    {
      id: makeWidgetId(),
      kind: "gauge",
      layout: { x: 200, y: 72, w: 184, h: 64 },
      label: L("Memory used", "Занято памяти"),
      source: {
        kind: "inline",
        script: memPercent.script,
        shell: memPercent.shell,
      },
      intervalMs: 10000,
      mapping: {
        mode: "numeric",
        numericThresholds: [
          { from: 92, color: "var(--color-danger)" },
          { from: 80, color: "var(--app-color-edit)" },
        ],
      },
      min: 0,
      max: 100,
      unit: "%",
    },
    {
      id: makeWidgetId(),
      kind: "sparkline",
      layout: { x: 16, y: 144, w: 176, h: 64 },
      label: L("CPU load trend", "Тренд загрузки CPU"),
      // Same probe as the CPU gauge; 60 samples @ 5s ≈ a 5-minute trend.
      source: {
        kind: "inline",
        script: cpuLoad.script,
        shell: cpuLoad.shell,
      },
      intervalMs: 5000,
      mapping: {
        mode: "numeric",
        numericThresholds: [
          { from: 85, color: "var(--color-danger)" },
          { from: 60, color: "var(--app-color-edit)" },
        ],
      },
      historyDepth: 60,
      // 10 of the 60 stored samples fit in the half-width chart; the rest
      // of the 5-minute trend is reachable via horizontal scroll.
      visibleBars: 10,
      unit: "%",
    },
    {
      id: makeWidgetId(),
      kind: "sparkline",
      layout: { x: 200, y: 144, w: 184, h: 64 },
      label: L("Memory used trend", "Тренд занятой памяти"),
      // Same probe as the memory gauge; 60 samples @ 5s ≈ a 5-minute trend.
      source: {
        kind: "inline",
        script: memPercent.script,
        shell: memPercent.shell,
      },
      intervalMs: 5000,
      mapping: {
        mode: "numeric",
        numericThresholds: [
          { from: 92, color: "var(--color-danger)" },
          { from: 80, color: "var(--app-color-edit)" },
        ],
      },
      historyDepth: 60,
      visibleBars: 10,
      unit: "%",
    },

    // ── Controls row: the alert threshold slider feeds the status probe,
    // its notify rule, and the live hint text beside it. ──
    {
      id: makeWidgetId(),
      kind: "slider",
      layout: { x: 16, y: 216, w: 176, h: 48 },
      label: L("Alert threshold", "Порог оповещения"),
      // Self-storing variable `${threshold}`: drives the CPU- and memory-load
      // status probes, their notify rules, and the dynamic hint text. The explicit
      // `defaultValue` is the initial position and `${threshold}` value —
      // which decouples it from `max` (the range now spans 5..90 and the
      // default stays 80 regardless).
      name: "threshold",
      // min 5 — a spike is still worth alerting on even at near-idle load;
      // the author picks any level between 5% and 90%.
      min: 5,
      max: 90,
      step: 5,
      defaultValue: 80,
      unit: "%",
    },
    cpuTopCountWidget,
    {
      id: makeWidgetId(),
      kind: "text",
      layout: { x: 200, y: 216, w: 184, h: 48 },
      label: "Threshold hint",
      // Live hint: `${threshold}` re-resolves on every slider move (the
      // same display-time resolver artifact labels use).
      content: L(
        "Notify when load ≥ ${threshold}%",
        "Уведомление при загрузке ≥ ${threshold}%",
      ),
      style: {
        fontSize: 12,
        color: "var(--color-text-muted)",
        bold: false,
        italic: false,
        align: "left",
      },
    },

    // ── Inspection row: the polled disk table and the process log. ──
    {
      id: makeWidgetId(),
      kind: "table",
      layout: { x: 16, y: 272, w: 368, h: 128 },
      label: L("Disks", "Диски"),
      // Every platform emits a normalised `mount|size|used|use%` stream, so
      // ONE fixed column set renders the table everywhere.
      source: {
        kind: "inline",
        script: diskTable.script,
        shell: diskTable.shell,
      },
      intervalMs: 30000,
      columns: [
        { name: "mount", index: 0, title: L("Mount", "Точка") },
        { name: "size", index: 1, title: L("Size", "Размер") },
        { name: "used", index: 2, title: L("Used", "Занято") },
        { name: "pct", index: 3, title: L("Use", "Использование") },
      ],
      rowActions: [],
      delimiter: "|",
    },
    processLogWidget,
    memoryLogWidget,
    netGapLogWidget,

    // ── Log control row: the status-backed recording toggle + docs link. ──
    {
      id: makeWidgetId(),
      kind: "toggle",
      layout: { x: 16, y: 784, w: 368, h: 56 },
      label: L("Log recording", "Запись лога"),
      // Status-backed toggle (the openvpn3 seed's pattern): the switch
      // position is DERIVED from the marker-file probe, so a click can never
      // run the wrong action. ON = recording (no marker), OFF = paused.
      // `pausesPollingOf` is the NATIVE half of the pause: while OFF, the
      // runner skips the readings-log probe entirely (frozen last value).
      pausesPollingOf: [
        processLogWidget.id,
        memoryLogWidget.id,
        netGapLogWidget.id,
      ],
      onAction: {
        kind: "inline",
        name: L("Resume log", "Возобновить лог"),
        script: logResume.script,
        shell: logResume.shell,
      },
      offAction: {
        kind: "inline",
        name: L("Pause log", "Пауза лога"),
        script: logPause.script,
        shell: logPause.shell,
      },
      status: {
        source: {
          kind: "inline",
          script: logStatus.script,
          shell: logStatus.shell,
        },
        intervalMs: 10000,
        mapping: {
          mode: "mapped",
          rules: [
            {
              match: "Recording",
              label: L("Recording", "Ведётся запись"),
              color: "var(--color-success)",
            },
            {
              match: "Paused",
              label: L("Paused", "Пауза"),
              color: "var(--app-color-edit)",
            },
          ],
        },
        onValue: "Recording",
      },
    },

  ];

  // Demonstrate Interface pages with the reference dashboard: CPU, RAM,
  // network connectivity, and disks. Each page has its own compact geometry
  // instead of inheriting the old stacked global layout.
  const cpuTabId = makeWidgetId();
  const ramTabId = makeWidgetId();
  const networkTabId = makeWidgetId();
  const diskTabId = makeWidgetId();
  const widgetTabs: Record<string, string> = {};
  const assignTab = (labels: string[], tabId: string): void => {
    const wanted = new Set(labels);
    for (const widget of widgets) {
      if (wanted.has(widget.label)) widgetTabs[widget.id] = tabId;
    }
  };
  assignTab(
    [
      L("Uptime", "Время работы"),
      L("CPU load", "Загрузка CPU"),
      L("CPU load trend", "Тренд загрузки CPU"),
      L("Top process log", "Топ-процесс по CPU"),
      L("Alert threshold", "Порог оповещения"),
      L("Top processes by CPU", "Топ процессов CPU"),
      "Threshold hint",
    ],
    cpuTabId,
  );
  assignTab(
    [
      L("Memory load", "Загрузка RAM"),
      L("Top processes by RAM", "Топ процессов RAM"),
      L("Memory used", "Занято памяти"),
      L("Memory used trend", "Тренд занятой памяти"),
      L("Top process by memory", "Топ-процесс по памяти"),
    ],
    ramTabId,
  );
  assignTab(
    [
      L("Connection gaps", "Разрывы связи"),
      L("Log recording", "Запись лога"),
    ],
    networkTabId,
  );
  assignTab(
    [
      L("Disks", "Диски"),
    ],
    diskTabId,
  );

  // Per-page geometry keeps each tab compact: the original widget layouts
  // were authored for one long scrolling page and would otherwise leave the
  // filtered page full of gaps.
  const tabLayouts: Record<string, Record<string, WidgetLayout>> = {};
  const tabPanelSizes: Record<string, PanelSize> = {};
  const assignLayouts = (
    tabId: string,
    specs: Array<{
      label: string;
      kind?: MiniAppWidget["kind"];
      layout: WidgetLayout;
    }>,
    panelSize: PanelSize,
  ): void => {
    for (const spec of specs) {
      const widget = widgets.find(
        (item) =>
          item.label === spec.label &&
          (spec.kind === undefined || item.kind === spec.kind),
      );
      if (widget !== undefined) {
        (tabLayouts[tabId] ??= {})[widget.id] = spec.layout;
      }
    }
    tabPanelSizes[tabId] = panelSize;
  };
  assignLayouts(
    cpuTabId,
    [
      {
        label: L("Uptime", "Время работы"),
        layout: { x: 16, y: 16, w: 112, h: 48 },
      },
      {
        label: L("CPU load", "Загрузка CPU"),
        kind: "status",
        layout: { x: 136, y: 16, w: 128, h: 48 },
      },
      {
        label: L("CPU load", "Загрузка CPU"),
        kind: "gauge",
        layout: { x: 16, y: 72, w: 176, h: 64 },
      },
      {
        label: L("CPU load trend", "Тренд загрузки CPU"),
        layout: { x: 200, y: 72, w: 184, h: 64 },
      },
      {
        label: L("Alert threshold", "Порог оповещения"),
        layout: { x: 16, y: 144, w: 176, h: 48 },
      },
      {
        label: L("Top processes by CPU", "Топ процессов CPU"),
        layout: { x: 200, y: 144, w: 184, h: 48 },
      },
      {
        label: "Threshold hint",
        layout: { x: 200, y: 144, w: 184, h: 48 },
      },
      {
        label: L("Top processes by CPU", "Топ процессов CPU"),
        layout: { x: 16, y: 200, w: 368, h: 48 },
      },
      {
        label: L("Top process log", "Топ-процесс по CPU"),
        layout: { x: 16, y: 256, w: 368, h: 120 },
      },
    ],
    { w: 400, h: 392 },
  );
  assignLayouts(
    ramTabId,
    [
      {
        label: L("Memory load", "Загрузка RAM"),
        layout: { x: 16, y: 16, w: 112, h: 48 },
      },
      {
        label: L("Memory used", "Занято памяти"),
        layout: { x: 136, y: 16, w: 128, h: 64 },
      },
      {
        label: L("Top processes by RAM", "Топ процессов RAM"),
        layout: { x: 16, y: 152, w: 368, h: 48 },
      },
      {
        label: L("Memory used trend", "Тренд занятой памяти"),
        layout: { x: 16, y: 88, w: 368, h: 64 },
      },
      {
        label: L("Top process by memory", "Топ-процесс по памяти"),
        layout: { x: 16, y: 208, w: 368, h: 120 },
      },
    ],
    { w: 400, h: 344 },
  );
  assignLayouts(
    networkTabId,
    [
      {
        label: L("Connection gaps", "Разрывы связи"),
        layout: { x: 16, y: 16, w: 368, h: 120 },
      },
      {
        label: L("Log recording", "Запись лога"),
        layout: { x: 16, y: 144, w: 368, h: 56 },
      },
    ],
    { w: 400, h: 216 },
  );
  assignLayouts(
    diskTabId,
    [
      {
        label: L("Disks", "Диски"),
        layout: { x: 16, y: 16, w: 368, h: 128 },
      },
    ],
    { w: 400, h: 160 },
  );

  return {
    name: "System Info",
    nameKey: "miniapps.seeds.systemInfo.name",
    description:
      "Tabbed dashboard: CPU and memory status, gauges, trends and process " +
      "logs, network gaps, and a disk table",
    descriptionKey: "miniapps.seeds.systemInfo.description",
    icon: "🖥️",
    widgets,
    tabs: [
      { id: cpuTabId, label: L("CPU", "CPU") },
      { id: ramTabId, label: "RAM" },
      { id: networkTabId, label: L("Network", "Сеть") },
      { id: diskTabId, label: L("Disks", "Диски") },
    ],
    widgetTabs,
    tabLayouts,
    tabPanelSizes,
    tags: ["system", "seed"],
    favorite: false,
    // No `os` restriction — every platform gets a working variant.
    // Panel layout: 400 wide fits the default runner window's content area
    // (480 minus padding). This shared size is only the fallback for a
    // legacy/no-tabs render; every shipped tab carries its compact size.
    panelSize: { w: 400, h: 968 },
  };
}

/**
 * The UI language the seed's user-visible widget strings are built in.
 * Widget labels/column titles/option labels are LITERAL text persisted with
 * the panel (unlike the mini-app's `name`/`description`, which carry i18n
 * keys), so the template is built in the CURRENT app language at the moment
 * the user adds it from the "From template" dialog — a Russian app yields a
 * Russian panel. `en` is the default and the historical behaviour.
 */
export type SeedLanguage = "en" | "ru";

function normalizeSeedLanguage(lang: string): SeedLanguage {
  return lang.toLowerCase().startsWith("ru") ? "ru" : "en";
}

/**
 * Materialize the built-in mini-app seeds for the given host platform in the
 * requested UI language. Each call produces fresh widget ids; the mini-app id
 * and timestamps are added by the store's `addMiniApp` when the seed is
 * persisted.
 *
 * Every platform receives the cross-platform "System Info" panel; Linux also
 * receives the `openvpn3` reference panel (`openvpn3` is a Linux utility).
 */
export function buildMiniAppSeedsForPlatform(
  platform: Platform,
  lang: string = "en",
): NewMiniAppInput[] {
  const seeds: NewMiniAppInput[] = [
    buildSystemInfoSeed(platform, normalizeSeedLanguage(lang)),
  ];
  if (platform === "linux") seeds.push(buildOpenvpn3Seed());
  return seeds;
}
