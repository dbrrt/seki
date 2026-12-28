/** Returned by `run` when a value was rejected. At least one issue has then been reported. */
export const INVALID: unique symbol = Symbol("seki.invalid");

export type Origin = "string" | "number" | "bigint" | "date" | "array" | "map" | "set";

/** An issue before its path and message are known. This is what message callbacks receive. */
export type RawIssue =
  | { code: "invalid_type"; expected: string }
  | { code: "invalid_value"; values: readonly unknown[] }
  | { code: "too_small"; origin: Origin; minimum: number | bigint | Date; inclusive: boolean }
  | { code: "too_big"; origin: Origin; maximum: number | bigint | Date; inclusive: boolean }
  | { code: "not_multiple_of"; divisor: number | bigint }
  | { code: "invalid_format"; format: string }
  | { code: "unrecognized_keys"; keys: string[] }
  | { code: "invalid_union"; errors: Issue[][]; discriminator?: string }
  | { code: "invalid_intersection" }
  | { code: "invalid_key"; issues: Issue[] }
  | { code: "invalid_element"; issues: Issue[] }
  | { code: "custom"; params?: Record<string, unknown> };

export type Issue = RawIssue & { path: PropertyKey[]; message: string };

/** A fixed message, or a function that builds one from the issue. */
export type Message = string | ((issue: RawIssue) => string);

export type ErrorMap = (issue: RawIssue) => string | undefined;

export interface ParseParams {
  /** Overrides default messages for this call. Messages set on a schema still win. */
  errorMap?: ErrorMap;
}

export interface Context {
  readonly issues: Issue[];
  readonly errorMap: ErrorMap | undefined;
}

export function createContext(errorMap?: ErrorMap): Context {
  return { issues: [], errorMap };
}

export function report(ctx: Context, raw: RawIssue, input: unknown, message?: Message): typeof INVALID {
  const issue = raw as Issue;
  issue.path = [];
  issue.message =
    (typeof message === "function" ? message(raw) : message) ?? ctx.errorMap?.(raw) ?? defaultMessage(raw, input);
  ctx.issues.push(issue);
  return INVALID;
}

/** Adds `key` in front of the path of every issue reported since `start`. */
export function prefix(issues: Issue[], start: number, key: PropertyKey): void {
  for (let i = start; i < issues.length; i++) {
    const issue = issues[i] as Issue;
    if (issue.path.length === 0) issue.path = [key];
    else issue.path.unshift(key);
  }
}

export function typeName(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number" && !Number.isFinite(value)) return String(value);
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "invalid date" : "date";
  if (value instanceof Map) return "map";
  if (value instanceof Set) return "set";
  return typeof value;
}

function show(value: unknown): string {
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "bigint") return `${value}n`;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

const UNITS: Partial<Record<Origin, string>> = {
  string: " characters",
  array: " items",
  map: " entries",
  set: " items",
};

function defaultMessage(issue: RawIssue, input: unknown): string {
  switch (issue.code) {
    case "invalid_type":
      return `Invalid input: expected ${issue.expected}, received ${typeName(input)}`;
    case "invalid_value":
      return issue.values.length === 1
        ? `Invalid input: expected ${show(issue.values[0])}`
        : `Invalid option: expected one of ${issue.values.map(show).join("|")}`;
    case "too_small":
      return `Too small: expected ${issue.origin} to ${UNITS[issue.origin] ? "have" : "be"} ${issue.inclusive ? ">=" : ">"}${show(issue.minimum)}${UNITS[issue.origin] ?? ""}`;
    case "too_big":
      return `Too big: expected ${issue.origin} to ${UNITS[issue.origin] ? "have" : "be"} ${issue.inclusive ? "<=" : "<"}${show(issue.maximum)}${UNITS[issue.origin] ?? ""}`;
    case "not_multiple_of":
      return `Invalid number: must be a multiple of ${show(issue.divisor)}`;
    case "invalid_format":
      return `Invalid ${issue.format}`;
    case "unrecognized_keys":
      return `Unrecognized key${issue.keys.length > 1 ? "s" : ""}: ${issue.keys.map(show).join(", ")}`;
    case "invalid_intersection":
      return "Invalid input: intersection results could not be merged";
    case "invalid_key":
      return "Invalid key";
    case "invalid_element":
      return "Invalid element";
    default:
      return "Invalid input";
  }
}

export function formatPath(path: readonly PropertyKey[]): string {
  let out = "";
  for (const key of path) {
    if (typeof key === "number") out += `[${key}]`;
    else if (typeof key === "string" && /^[A-Za-z_$][\w$]*$/.test(key)) out += out ? `.${key}` : key;
    else out += `[${typeof key === "string" ? JSON.stringify(key) : String(key)}]`;
  }
  return out;
}

export function formatIssues(issues: readonly Issue[]): string {
  return issues
    .map((i) => (i.path.length ? `✖ ${i.message}\n  → at ${formatPath(i.path)}` : `✖ ${i.message}`))
    .join("\n");
}

export class SekiError extends Error {
  declare readonly issues: Issue[];

  constructor(issues: Issue[]) {
    super(formatIssues(issues));
    this.issues = issues;
  }

  /** Creates an error without capturing a stack trace, which dominates the cost of rejecting input. */
  static withoutStack(issues: Issue[]): SekiError {
    const error = Object.create(SekiError.prototype);
    error.issues = issues;
    return error;
  }

  static {
    Object.defineProperty(SekiError.prototype, "name", { value: "SekiError", configurable: true, writable: true });
    // Used by errors created without a stack: their message is only built when read.
    Object.defineProperty(SekiError.prototype, "message", {
      configurable: true,
      get(this: SekiError) {
        return this.issues ? formatIssues(this.issues) : "";
      },
      set(this: SekiError, value: string) {
        Object.defineProperty(this, "message", { value, configurable: true, writable: true });
      },
    });
  }
}

export type SafeParseResult<T> =
  { success: true; data: T; error?: undefined } | { success: false; data?: undefined; error: SekiError };
