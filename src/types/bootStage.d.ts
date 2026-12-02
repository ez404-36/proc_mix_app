// Ambient declaration for the classic boot-progress inline script installed
// by `index.html` and `miniapp-runner.html` (see the `boot-loader` markup +
// script in both — vite has no HTML templating, so the two windows duplicate
// the same pre-JS loader). The hook advances the loader's stage label once
// the window's module entry finally executes; it is absent everywhere else
// (tests, other windows), hence optional.
interface Window {
  __bootStage?: (stage: "modules" | "mount") => void;
}
