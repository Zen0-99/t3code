import { assert, describe, it } from "@effect/vitest";
import { RunId } from "@t3tools/contracts/baseSchemas";
import { type OrchestrationV2ProviderFailure } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";

import { autoRetryFailure, providerFailureRetryAttempt } from "./providerFailureRetry.ts";

const now = DateTime.makeUnsafe("2026-12-20T17:38:00.000Z");
const minutesAfterNow = (failure: OrchestrationV2ProviderFailure | null) =>
  failure?.resetAt == null
    ? null
    : (Date.parse(failure.resetAt) - DateTime.toEpochMillis(now)) / 60_000;

const gatewayTimeout: OrchestrationV2ProviderFailure = {
  class: "provider_error",
  message:
    'API Error: 524 {"title":"Error 524: A timeout occurred","status":524,"retryable":true,"retry_after":120}',
  code: "api_error_524",
  retryable: null,
};
const weeklyLimit: OrchestrationV2ProviderFailure = {
  class: "usage_limit",
  message: "You've hit your weekly limit",
  code: "api_error_429",
  retryable: true,
  resetAt: "2026-12-22T22:00:00.000Z",
};

describe("autoRetryFailure", () => {
  it("retries a gateway timeout as a short usage limit, honouring retry_after", () => {
    const retried = autoRetryFailure({
      failure: { ...gatewayTimeout, message: gatewayTimeout.message.replace("120", "600") },
      softUsageLimits: false,
      retryAttempts: 3,
      attempt: 0,
      now,
    });
    assert.deepInclude(retried, { class: "usage_limit", autoRetry: true, code: "api_error_524" });
    assert.equal(minutesAfterNow(retried), 10);
  });

  it("backs off per attempt and stops at the attempt cap", () => {
    const at = (attempt: number) =>
      minutesAfterNow(
        autoRetryFailure({
          failure: gatewayTimeout,
          softUsageLimits: false,
          retryAttempts: 3,
          attempt,
          now,
        }),
      );
    assert.deepEqual([0, 1, 2, 3].map(at), [2, 5, 15, null]);
  });

  it("leaves failures alone when retrying is off or the error is not retryable", () => {
    const base = { softUsageLimits: false, retryAttempts: 0, attempt: 0, now };
    assert.isNull(autoRetryFailure({ ...base, failure: gatewayTimeout }));
    assert.isNull(
      autoRetryFailure({
        ...base,
        retryAttempts: 3,
        failure: { ...gatewayTimeout, code: "api_error_400", message: "API Error: 400 bad" },
      }),
    );
    assert.isNull(autoRetryFailure({ ...base, retryAttempts: 3, failure: weeklyLimit }));
  });

  it("turns a soft instance's weekly limit into a short retry", () => {
    const retried = autoRetryFailure({
      failure: weeklyLimit,
      softUsageLimits: true,
      retryAttempts: 0,
      attempt: 0,
      now,
    });
    assert.isTrue(retried?.autoRetry);
    assert.equal(minutesAfterNow(retried), 2);
  });
});

describe("providerFailureRetryAttempt", () => {
  it("counts the limit continuations that led to a run", () => {
    const runs = [
      { id: RunId.make("a") },
      { id: RunId.make("b"), usageLimitContinuationOfRunId: RunId.make("a") },
      { id: RunId.make("c"), usageLimitContinuationOfRunId: RunId.make("b") },
    ];
    assert.equal(providerFailureRetryAttempt(RunId.make("a"), runs), 0);
    assert.equal(providerFailureRetryAttempt(RunId.make("c"), runs), 2);
  });
});
