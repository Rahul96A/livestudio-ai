/**
 * Client instrumentation: initialize Sentry browser SDK if a DSN is set.
 * Kept dependency-light — dynamic import so the SDK isn't bundled when
 * error monitoring is disabled.
 */
export async function register(): Promise<void> {
  const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
  if (!dsn) return;
  try {
    // Variable specifier so TS/webpack treat this as a fully dynamic optional
    // dependency — the app builds and runs whether or not @sentry/nextjs is installed.
    const sentryPkg = "@sentry/nextjs";
    const mod = (await import(/* webpackIgnore: true */ sentryPkg).catch(
      () => null,
    )) as { init: (opts: Record<string, unknown>) => void } | null;
    if (!mod) return;
    mod.init({
      dsn,
      tracesSampleRate: 0.1,
      replaysSessionSampleRate: 0,
      replaysOnErrorSampleRate: 0.5,
    });
  } catch {
    // Sentry optional; never block app boot on it
  }
}
