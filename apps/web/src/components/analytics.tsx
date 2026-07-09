"use client";

import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import posthog from "posthog-js";

/**
 * PostHog product analytics. No-ops unless NEXT_PUBLIC_POSTHOG_KEY is set,
 * so local/dev runs stay clean. Tracks pageviews on route change.
 */

let initialized = false;

export function Analytics() {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  useEffect(() => {
    const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
    if (!key || initialized) return;
    posthog.init(key, {
      api_host: process.env.NEXT_PUBLIC_POSTHOG_HOST ?? "https://us.i.posthog.com",
      capture_pageview: false,
      persistence: "localStorage",
    });
    initialized = true;
  }, []);

  useEffect(() => {
    if (!initialized) return;
    posthog.capture("$pageview", {
      $current_url: `${window.location.origin}${pathname}${searchParams.toString() ? `?${searchParams}` : ""}`,
    });
  }, [pathname, searchParams]);

  return null;
}
