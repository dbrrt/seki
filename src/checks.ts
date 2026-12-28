import { type Context, INVALID, type Message, type Origin, type RawIssue, report } from "./core.ts";

export interface Check {
  readonly kind: string;
  readonly value: unknown;
  /** Present when the check is a pure predicate, which lets generated code call it directly. */
  readonly test: ((value: never) => boolean) | undefined;
  /** Returns the value to continue with, after reporting any issue. */
  run(value: unknown, ctx: Context): unknown;
  readonly runAsync: ((value: unknown, ctx: Context) => Promise<unknown>) | undefined;
}

export const NO_CHECKS: readonly Check[] = [];

export function predicate<T>(
  kind: string,
  value: unknown,
  test: (value: T) => boolean,
  issue: () => RawIssue,
  message: Message | undefined,
): Check {
  return {
    kind,
    value,
    test,
    run(input, ctx) {
      if (!test(input as T)) report(ctx, issue(), input, message);
      return input;
    },
    runAsync: undefined,
  };
}

export function overwrite<T>(kind: string, fn: (value: T) => T): Check {
  return { kind, value: undefined, test: undefined, run: (input) => fn(input as T), runAsync: undefined };
}

export function applyChecks(checks: readonly Check[], value: unknown, ctx: Context): unknown {
  const start = ctx.issues.length;
  let out = value;
  for (let i = 0; i < checks.length; i++) {
    const check = checks[i] as Check;
    // Calling the predicate directly saves a call. `run` is only needed to report the issue.
    if (check.test === undefined || !check.test(out as never)) out = check.run(out, ctx);
  }
  return ctx.issues.length === start ? out : INVALID;
}

export async function applyChecksAsync(checks: readonly Check[], value: unknown, ctx: Context): Promise<unknown> {
  const start = ctx.issues.length;
  let out = value;
  for (const check of checks) out = check.runAsync ? await check.runAsync(out, ctx) : check.run(out, ctx);
  return ctx.issues.length === start ? out : INVALID;
}

type Limit = number | bigint | Date;

export function minimum(origin: Origin, limit: Limit, inclusive: boolean, message?: Message): Check {
  return predicate<Limit>(
    inclusive ? "min" : "gt",
    limit,
    inclusive ? (v) => v >= limit : (v) => v > limit,
    () => ({ code: "too_small", origin, minimum: limit, inclusive }),
    message,
  );
}

export function maximum(origin: Origin, limit: Limit, inclusive: boolean, message?: Message): Check {
  return predicate<Limit>(
    inclusive ? "max" : "lt",
    limit,
    inclusive ? (v) => v <= limit : (v) => v < limit,
    () => ({ code: "too_big", origin, maximum: limit, inclusive }),
    message,
  );
}

export function minLength(origin: "string" | "array", limit: number, message?: Message): Check {
  return predicate<{ length: number }>(
    "minLength",
    limit,
    (v) => v.length >= limit,
    () => ({ code: "too_small", origin, minimum: limit, inclusive: true }),
    message,
  );
}

export function maxLength(origin: "string" | "array", limit: number, message?: Message): Check {
  return predicate<{ length: number }>(
    "maxLength",
    limit,
    (v) => v.length <= limit,
    () => ({ code: "too_big", origin, maximum: limit, inclusive: true }),
    message,
  );
}

export function minSize(origin: "map" | "set", limit: number, message?: Message): Check {
  return predicate<{ size: number }>(
    "minSize",
    limit,
    (v) => v.size >= limit,
    () => ({ code: "too_small", origin, minimum: limit, inclusive: true }),
    message,
  );
}

export function maxSize(origin: "map" | "set", limit: number, message?: Message): Check {
  return predicate<{ size: number }>(
    "maxSize",
    limit,
    (v) => v.size <= limit,
    () => ({ code: "too_big", origin, maximum: limit, inclusive: true }),
    message,
  );
}
