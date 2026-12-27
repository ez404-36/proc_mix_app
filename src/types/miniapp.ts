import type { Shell, VariableSpec } from "./command";
import type { Platform } from "./platform";

// Общая форма HTTP-запроса, исполняемого КОМАНДОЙ ЯДРА (Rust) — никогда не
// `fetch` из рендерера. `${name}`-ссылки на артефакты в `url`, значениях
// `headers` и `body` подставляются на стороне Rust тем же парсером, что и в
// скриптах команд (`core/parser.rs`). См. `run_miniapp_http_probe`.
export interface MiniAppHttpSpec {
  url: string;
  method: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  /**
   * Optional per-source poll interval. Wire-only for now: the status widget's
   * own `intervalMs` remains the poller's schedule; keeping the field on the
   * shared shape lets a future per-source override land without a migration.
   */
  intervalMs?: number;
}

// Контент кнопки: ссылка на библиотечную команду, inline-скрипт ИЛИ
// HTTP-запрос (исполняется ядром, см. `run_miniapp_http_probe`).
export type MiniAppAction =
  // Ссылка на существующую глобальную команду по id (как workflow node).
  | { kind: "commandRef"; commandId: string }
  // Inline-скрипт, автономно живущий внутри мини-приложения.
  | {
      kind: "inline";
      name: string;
      script: string;
      shell?: Shell;
      args?: string[];
      workingDir?: string;
      env?: Record<string, string>;
      runAsAdmin?: boolean;
      variables?: VariableSpec[];
    }
  | ({ kind: "http" } & MiniAppHttpSpec);

// Источник значения статуса.
export type StatusSource =
  | { kind: "commandRef"; commandId: string }
  | { kind: "inline"; script: string; shell?: Shell; variables?: VariableSpec[] }
  | ({ kind: "http" } & MiniAppHttpSpec)
  /**
   * Built-in shell-free probe of ProcMix's own process tree (backend process
   * + descendants). The backend returns named numeric fields such as
   * `totalCpuPercent` / `totalMemoryMiB`; the process rows are also available
   * as a whitespace-separated stdout table (`pid name cpu rss_mib`).
   */
  | { kind: "self" };

// Один вариант выбора для `select` / `checklist`. `value` — что попадает в
// артефакт; когда пуст, используется `label` (см. `optionValueFor` в
// `MiniAppWidget.tsx`).
export interface MiniAppOption {
  value: string;
  label: string;
}

// Одна колонка таблицы. `name` — идентификатор колонки: он становится
// ключом переменной построчного действия (`row.<name>`, подставляется
// штатным core::parser на стороне Rust) и по умолчанию — заголовком
// колонки, пока не задан явный `title`. `index` — 0-based позиция ячейки
// в строке вывода зонда.
export interface MiniAppTableColumn {
  name: string;
  index: number;
  title?: string;
}

// Построчное действие таблицы. Всегда inline (без kind-дискриминанта
// `MiniAppAction`): таблица не ссылается на библиотечные команды, строки
// без самодостаточного скрипта не имеют смысла. Значения строки попадают
// в `RunOptions.variableValues` с ключами `row.<имя колонки>`.
export interface MiniAppTableRowAction {
  label: string;
  icon?: string;
  script: string;
  runAsAdmin?: boolean;
  shell?: Shell;
}

// One named page of the mini-app's Interface tab. `id` is stable and is
// referenced by `MiniApp.widgetTabs`; `label` is user-visible.
export interface MiniAppTab {
  id: string;
  label: string;
  icon?: string;
}

// Как вывести статус из результата команды.
export type StatusMapping = {
  // Имя поля из outputSchema (по умолчанию returnValue).
  field?: string;
  // `numeric` извлекает первое число из значения и красит его по диапазонам
  // `numericThresholds` (см. ниже).
  mode: "raw" | "mapped" | "numeric";
  // Для mode: "mapped" — value -> label/color.
  rules?: {
    match: string;
    // Стратегия сравнения `match` с сырым значением зонда: точное равенство
    // (по умолчанию, если поле отсутствует — обратная совместимость со
    // старыми сохранёнными правилами), вхождение подстроки, либо regex.
    matchMode?: "exact" | "contains" | "regex";
    label: string;
    color?: string;
  }[];
  // Для mode: "numeric" — нижние границы диапазонов: value >= from → color.
  // Проверяются от большего `from` к меньшему; значение ниже всех границ
  // получает цвет по умолчанию. Верхняя граница не нужна: верхний диапазон
  // всегда открыт («от X и выше»).
  numericThresholds?: NumericThreshold[];
};

// Один диапазон numeric-mapping. `color` — токен вида var(--color-*).
export interface NumericThreshold {
  // Нижняя граница. Когда задано непустое `fromVariable`, граница берётся
  // из ЖИВОГО значения этой переменной (артефакт/слайдер/выбор) на каждом
  // тике, а `from` становится фолбэком на случай отсутствия/нечислового
  // значения.
  from: number;
  fromVariable?: string;
  color?: string;
}

// Одно правило notify: то же сравнение сырого значения зонда, что и у
// правил mapping (`matchMode` по умолчанию `exact` — обратная
// совместимость со старыми сохранёнными правилами).
export interface MiniAppNotifyRule {
  match: string;
  matchMode?: "exact" | "contains" | "regex";
}

// Опциональные правила системных уведомлений у `status`-виджета. Когда сырое
// значение зонда ПЕРЕХОДИТ из «не-матч» в «матч» (переход, а не каждый тик),
// поллер вызывает Rust-команду системного уведомления; `title` / `body` —
// шаблоны с `${artifact}`-ссылками (резолв и редакция секретов — Rust).
export interface MiniAppNotifyConfig {
  rules: MiniAppNotifyRule[];
  title: string;
  body: string;
}

// Положение и размер виджета на холсте редактора (в пикселях).
export interface WidgetLayout {
  x: number;
  y: number;
  w: number;
  h: number;
}

// Размер главной панели мини-приложения (в пикселях). Это свойство самого
// мини-приложения, а не виджета: панель — это bordered-прямоугольник, внутри
// которого размещаются виджеты; перетаскивается за маркер в правом нижнем углу
// и рендерится раннером в указанном размере.
export interface PanelSize {
  w: number;
  h: number;
}

// Стиль отображения текстового виджета (статичная подпись).
export interface TextStyle {
  fontSize: number; // px, default 14
  color?: string; // token like "var(--color-text)" or a hex; undefined = default text color
  bold: boolean; // default false
  italic: boolean; // default false
  align: "left" | "center" | "right"; // default "left"
}

// Стиль отображения кнопки/переключателя. В отличие от TextStyle — не
// обязателен на уровне виджета: `undefined` означает полностью дефолтный вид
// (нулевые визуальные изменения для уже сохранённых виджетов).
export interface WidgetStyle {
  color?: string; // token like "var(--color-...)" or a hex; undefined = theme default
  variant: "fill" | "outline"; // default "fill"
}

// Один виджет на панели.
export type MiniAppWidget =
  | {
      id: string;
      kind: "button";
      layout: WidgetLayout;
      label: string;
      icon?: string;
      action: MiniAppAction;
      // Опциональный текст подтверждения перед запуском действия. Поддерживает
      // ссылки на артефакты вида ${name} (резолвятся на момент клика). Пусто /
      // undefined — кнопка запускается сразу, без диалога.
      confirm?: string;
      style?: WidgetStyle;
    }
  | {
      id: string;
      kind: "toggle";
      layout: WidgetLayout;
      label: string;
      onAction: MiniAppAction;
      offAction: MiniAppAction;
      status?: {
        source: StatusSource;
        intervalMs?: number;
        mapping: StatusMapping;
        // Значение статуса, означающее «переключатель включён». Сравнивается
        // (без учёта регистра и пробелов по краям) с сырым значением зонда и с
        // его отображаемой меткой. Когда поле не задано, используется старая
        // эвристика «зонд завершился успешно» — см. `resolveToggleOnState`.
        onValue?: string;
      };
      // Чьи опросы ПАУЗИТЬ, когда переключатель НЕ в положении ON. Цели —
      // только опрашиваемые виджеты (status/gauge/sparkline/table/
      // log-viewer), не сам переключатель. Пока состояние зонда неизвестно
      // (первый тик / загрузка), пауза НЕ применяется — панель стартует в
      // режиме «всё работает». Заморозка — последнее значение цели просто
      // перестаёт обновляться, история буферов не теряется.
      pausesPollingOf?: string[];
      style?: WidgetStyle;
    }
  | {
      id: string;
      kind: "status";
      layout: WidgetLayout;
      label: string;
      source: StatusSource;
      intervalMs: number;
      mapping: StatusMapping;
      // Опциональные notify-правила (W5). `undefined` — уведомления
      // выключены; записи, сохранённые до появления поля, декодируются
      // без изменений (serde default на wire-стороне).
      notify?: MiniAppNotifyConfig;
    }
  | {
      id: string;
      kind: "artifact";
      layout: WidgetLayout;
      name: string;
      label: string;
      value: string;
      variant: "path" | "text" | "secret";
      // Placeholder shown in the empty input. Empty/undefined — the localized
      // default («Введите значение» / "Enter value") from the renderer.
      placeholder?: string;
      // Persist this artifact's runtime value back to the mini-app's SQLite
      // record so it survives an app restart. Default `false`/`undefined`.
      // MUST NEVER be `true` on a `secret` variant — enforced by editor
      // validation (`validateMiniApp.ts`) and independently re-checked at
      // the runner's write-back point.
      persist?: boolean;
    }
  | {
      id: string;
      kind: "text";
      layout: WidgetLayout;
      // Внутренняя подпись для списка/сводки виджетов в редакторе (как у
      // прочих виджетов). ОТОБРАЖАЕТСЯ не она, а `content`.
      label: string;
      // Отображаемый текст; поддерживает ссылки на артефакты вида ${name}.
      content: string;
      style: TextStyle;
    }
  | {
      id: string;
      kind: "slider";
      layout: WidgetLayout;
      label: string;
      // Собственное имя переменной слайдера: по умолчанию значение хранится
      // САМ слайдер (runtime-карта значений под этим именем), и на него можно
      // ссылаться как ${name} из других виджетов и команд.
      name: string;
      // ОПЦИОНАЛЬНАЯ проекция: непустое имя артефакта-приёмника. Тогда
      // значение пишется в артефакт (`onArtifactChange(targetArtifact, ...)`)
      // вместо собственного хранения. Пусто/undefined — собственное хранение.
      targetArtifact?: string;
      // ЯВНОЕ начальное значение. undefined — прежнее поведение (позиция
      // max). Заданное значение зажимается в [min, max] и становится и
      // стартовой позицией бегунка, и значением `${name}` до первого
      // взаимодействия — так автор управляет дефолтом, не подгоняя max.
      defaultValue?: number;
      min: number;
      max: number;
      step: number;
      // Подпись единицы рядом со значением («%», «GiB»). Опционально.
      unit?: string;
      // Акцентный цвет дорожки/бегунка (accent-color). Токен вида
      // var(--color-...) или hex; undefined — платформенный дефолт.
      accent?: string;
    }
  | {
      id: string;
      kind: "select";
      layout: WidgetLayout;
      label: string;
      // Собственное имя переменной: по умолчанию значение хранит сам виджет
      // и доступно другим как ${name}.
      name: string;
      // Опциональная проекция в артефакт (см. слайдер): непусто — значение
      // пишется в этот артефакт вместо собственного хранения.
      targetArtifact?: string;
      // Явный начальный выбор: ДОЛЖЕН совпадать с `value` одного из
      // options (валидация проверяет). undefined/"" — прежнее поведение
      // (виджет стартует невыбранным).
      defaultValue?: string;
      options: MiniAppOption[];
    }
  | {
      id: string;
      kind: "checklist";
      layout: WidgetLayout;
      label: string;
      // Как у select: собственное имя + опциональная проекция в артефакт.
      name: string;
      targetArtifact?: string;
      // Начально отмеченные значения: подмножество option values через
      // ", " (формат рантайма). Каждый элемент должен совпадать с value
      // одного из options (валидация проверяет). undefined/"" — ничего
      // не отмечено.
      defaultValue?: string;
      options: MiniAppOption[];
    }
  | {
      id: string;
      kind: "gauge";
      layout: WidgetLayout;
      label: string;
      source: StatusSource;
      intervalMs: number;
      mapping: StatusMapping;
      // Шкала индикатора: значение зажимается в [min, max].
      min: number;
      max: number;
      // Подпись единицы рядом со значением («%», «GiB»). Опционально.
      unit?: string;
    }
  | {
      id: string;
      kind: "sparkline";
      layout: WidgetLayout;
      label: string;
      source: StatusSource;
      intervalMs: number;
      mapping: StatusMapping;
      // Сколько последних значений держать в истории сессии (2..120).
      historyDepth: number;
      // Сколько ПОСЛЕДНИХ значений видно на экране без прокрутки (1..120;
      // по умолчанию 20). Когда в истории больше значений, график
      // прокручивается горизонтально к более старым точкам. undefined —
      // дефолт 20 (поведение до появления поля).
      visibleBars?: number;
      unit?: string;
    }
  | {
      id: string;
      kind: "table";
      layout: WidgetLayout;
      label: string;
      // Источник строк: headless-зонд (тот же `run_miniapp_status_probe`,
      // что у status/gauge), вывод парсится в строки таблицы на фронте.
      source: StatusSource;
      intervalMs: number;
      columns: MiniAppTableColumn[];
      rowActions: MiniAppTableRowAction[];
      // Разделитель ячеек внутри строки вывода. Пусто/undefined — split
      // по whitespace (см. `utils/miniappTable.parseTableRows`).
      delimiter?: string;
    }
  | {
      id: string;
      kind: "log-viewer";
      layout: WidgetLayout;
      label: string;
      // Источник строк: headless-зонд (`run_miniapp_status_probe`); вывод
      // аппендится в сессионный буфер компонента — НЕ в SQLite и НЕ в
      // History. Смена панели пересоздаёт виджет и сбрасывает буфер.
      source: StatusSource;
      intervalMs: number;
      // Сколько последних строк держать в буфере сессии (1..500).
      maxLines: number;
      // Автопрокрутка вниз на новый вывод.
      autoScroll: boolean;
    }
  | {
      id: string;
      kind: "link";
      layout: WidgetLayout;
      label: string;
      // URL для открытия; поддерживает ссылки на артефакты вида ${name}
      // (резолв в момент отображения, как у текстового виджета). Открывается
      // системным opener-плагином ядра (`openUrl`), не `window.open`.
      url: string;
    };

// Само мини-приложение.
export interface MiniApp {
  id: string;
  name: string;
  /**
   * Optional i18next translation key for the display name. When set, UI code
   * should render `t(nameKey)` instead of `name`. Used by built-in/demo
   * (seed) mini-apps so their labels follow the active language. User-created
   * mini-apps MUST NOT set this — their literal `name` is preserved as typed.
   * Mirrors `Command.nameKey`.
   */
  nameKey?: string;
  description?: string;
  /**
   * Optional i18next translation key for the display description. Same rules
   * as `nameKey`: seeds only, never user input. Mirrors
   * `Command.descriptionKey`.
   */
  descriptionKey?: string;
  icon?: string;
  widgets: MiniAppWidget[];
  /**
   * Optional named pages inside the runner's Interface area. Absent/empty =
   * the legacy single-page panel. Assignments live in `widgetTabs`, so the
   * widget union itself stays storage-compatible and tab deletion never has
   * to rewrite every widget variant.
   */
  tabs?: MiniAppTab[];
  /**
   * Widget id → tab id. A missing/unknown assignment means "show on every
   * tab" (a global control), preserving panels authored before tabs existed.
   */
  widgetTabs?: Record<string, string>;
  /**
   * Independent widget geometry for a tab: `tabId -> widgetId -> layout`.
   * A widget without an override falls back to its shared `layout`, which
   * keeps legacy panels and freshly created tabs working before the author
   * moves that widget.
   */
  tabLayouts?: Record<string, Record<string, WidgetLayout>>;
  /**
   * Independent panel size for a tab. A missing entry falls back to the
   * mini-app's shared `panelSize`.
   */
  tabPanelSizes?: Record<string, PanelSize>;
  tags: string[];
  categoryId?: string;
  favorite: boolean;
  createdAt: string;
  updatedAt: string;
  lastRunAt?: string;
  runCount: number;
  os?: Platform[];
  // Размер главной панели (в пикселях). Виджеты размещаются внутри неё и
  // ограничены её границами; раннер рендерит панель в указанном размере.
  panelSize: PanelSize;
}

export type MiniAppView = "miniapps" | "miniapp-editor" | "miniapp-runner";

/**
 * Target for the full-screen mini-app editor (`miniapp-editor` view).
 * `mode` discriminates create vs. edit; `miniappId` is the existing
 * `MiniApp.id` to edit, or `null` when creating — mirrors the
 * `commandEditorTarget` contract for commands.
 */
export interface MiniAppEditorTarget {
  mode: "create" | "edit";
  miniappId: string | null;
  /** Crash-safe creation draft id; create mode only. */
  draftId?: string;
  /**
   * Pre-fill the category (free-form name, like every entity's
   * `categoryId`) when entering create mode from the by-category Library
   * view ("+ Создать" flow with a specific category selected in the
   * header). Ignored in edit mode.
   */
  initialCategory?: string;
}

/**
 * Lifecycle event for a mini-app's standalone runner window, streamed on the
 * `miniapp-window-event` Tauri channel. Mirrors the Rust `MiniAppWindowEvent`
 * enum (`platform::miniapp_window`) — `tag: "kind"`, camelCase fields. Every
 * open webview receives it, so the main window's Library tile (and, in the
 * mini-app's own window, nothing — it never subscribes) can track which
 * mini-apps currently have an open window.
 */
export type MiniAppWindowEvent =
  | { kind: "opened"; id: string }
  | { kind: "closed"; id: string };
