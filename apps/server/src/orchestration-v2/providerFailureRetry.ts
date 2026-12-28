import type {
  OrchestrationV2ProviderFailure,
  OrchestrationV2Run,
} from "@t3tools/contracts/orchestrationV2";
import type { RunId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";

const RETRY_BACKOFF_MINUTES = [2, 5, 15, 30, 60] as const;
/** Attempts a soft-limit instance gets even when retrying provider errors is off. */
export const SOFT_USAGE_LIMIT_RETRY_ATTEMPTS = 6;

// Gateway timeouts (Cloudflare 52x) and upstream 5xx come back as the final API error text.
const RETRYABLE_STATUS = /^api_error_(?:5\d\d)$/u;
const RETRYABLE_FLAG = /\\?"retryable\\?"\s*:\s*true/u;
const RETRY_AFTER_SECONDS = /\\?"retry_after\\?"\s*:\s*(\d{1,6})/u;

function retryableProviderError(failure: OrchestrationV2ProviderFailure): boolean {
  if (failure.class !== "provider_error" && failure.class !== "transport_error") return false;
  return (
    failure.retryable === true ||
    RETRYABLE_STATUS.test(failure.code ?? "") ||
    RETRYABLE_FLAG.test(failure.message)
  );
}

/** How many automatic retries already led to `run`: its chain of limit continuations. */
export function providerFailureRetryAttempt(
  runId: RunId,
  runs: ReadonlyArray<Pick<OrchestrationV2Run, "id" | "usageLimitContinuationOfRunId">>,
): number {
  const byId = new Map(runs.map((run) => [run.id, run]));
  let attempts = 0;
  let current = byId.get(runId);
  while (current?.usageLimitContinuationOfRunId !== undefined && attempts <= runs.length) {
    attempts += 1;
    current = byId.get(current.usageLimitContinuationOfRunId);
  }
  return attempts;
}

/**
 * A terminal failure the server retries itself, recast as a usage limit that resets after a
 * capped backoff so limit recovery resumes the run. Soft-limit instances retry usage limits
 * and retryable errors; other instances retry retryable errors when `retryAttempts` allows.
 * Returns null when the failure ends the run as before.
 */
export function autoRetryFailure(input: {
  readonly failure: OrchestrationV2ProviderFailure;
  readonly softUsageLimits: boolean;
  readonly retryAttempts: number;
  readonly attempt: number;
  readonly now: DateTime.Utc;
}): OrchestrationV2ProviderFailure | null {
  const { failure, softUsageLimits, attempt, now } = input;
  const maxAttempts = softUsageLimits
    ? Math.max(input.retryAttempts, SOFT_USAGE_LIMIT_RETRY_ATTEMPTS)
    : input.retryAttempts;
  if (attempt >= maxAttempts) return null;
  const retried =
    (softUsageLimits && failure.class === "usage_limit") || retryableProviderError(failure);
  if (!retried) return null;
  const backoffMinutes =
    RETRY_BACKOFF_MINUTES[Math.min(attempt, RETRY_BACKOFF_MINUTES.length - 1)] ?? 2;
  const retryAfterSeconds = Number(RETRY_AFTER_SECONDS.exec(failure.message)?.[1] ?? 0);
  const delayMs = Math.max(backoffMinutes * 60_000, retryAfterSeconds * 1_000);
  return {
    ...failure,
    class: "usage_limit",
    retryable: true,
    resetAt: DateTime.formatIso(DateTime.add(now, { milliseconds: delayMs })),
    autoRetry: true,
  };
}
