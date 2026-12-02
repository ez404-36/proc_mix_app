import { Component, type ErrorInfo, type ReactNode } from "react";
import i18n from "../i18n";

interface AppErrorBoundaryProps {
  children: ReactNode;
}

interface AppErrorBoundaryState {
  error: Error | null;
}

/**
 * Root error boundary for the app shell (`main.tsx` wraps `<App />` with it).
 *
 * React requires error boundaries to be class components (no hook API exists
 * for them) — the one sanctioned exception to the function-components-only
 * convention. Without it, an uncaught render error leaves the window blank /
 * stuck on the boot loader with no visible feedback: the error only exists in
 * the devtools console.
 *
 * Deliberately minimal: it reports the message verbatim (nothing here may
 * throw — if the fallback itself crashes, React gives up entirely) and points
 * at restart, which is the only recovery for a failed root render.
 */
export class AppErrorBoundary extends Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return { error };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {}

  render(): ReactNode {
    const { error } = this.state;
    if (error === null) return this.props.children;
    return (
      <div className="empty-state">
        <p>{i18n.t("appStartup.errorTitle")}</p>
        <p>{error.message}</p>
        <p>{i18n.t("appStartup.errorHint")}</p>
      </div>
    );
  }
}
