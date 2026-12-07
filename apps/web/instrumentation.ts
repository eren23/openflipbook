/**
 * Server-side Sentry init — Next.js calls this once per server boot.
 * Init is a no-op when SENTRY_DSN isn't set, so this file is safe to ship
 * without Sentry configured.
 */
import * as Sentry from "@sentry/nextjs";

function redactSensitiveHeaders(headers: Record<string, string> | undefined): void {
  if (!headers) return;
  for (const k of Object.keys(headers)) {
    const lower = k.toLowerCase();
    if (lower === "authorization" || lower.includes("api-key")) {
      headers[k] = "[redacted]";
    }
  }
}

export async function register(): Promise<void> {
  const dsn = process.env.SENTRY_DSN;
  if (!dsn) return;

  const runtime = process.env.NEXT_RUNTIME;
  if (runtime !== "nodejs" && runtime !== "edge") return;
  Sentry.init({
    dsn,
    environment: process.env.SENTRY_ENVIRONMENT ?? process.env.NODE_ENV,
    tracesSampleRate: Number(process.env.SENTRY_TRACES_SAMPLE_RATE ?? "0.1"),
    sendDefaultPii: false,
    beforeSend(event) {
      if (event.request) {
        delete event.request.data;
        delete event.request.cookies;
        redactSensitiveHeaders(event.request.headers);
      }
      return event;
    },
  });
}

export const onRequestError = Sentry.captureRequestError;
