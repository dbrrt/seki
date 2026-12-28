import { applyChecks, type Check, maximum, minimum, predicate } from "./checks.ts";
import { type Context, INVALID, type Message, report } from "./core.ts";
import type { CoerceDef } from "./primitives.ts";
import { Schema } from "./schema.ts";

function isMultiple(value: number, divisor: number): boolean {
  // Decimal steps such as 0.01 are not exact in binary, so the ratio is compared with a tolerance.
  const ratio = value / divisor;
  const rounded = Math.round(ratio);
  return Math.abs(ratio - rounded) <= Number.EPSILON * 2 * Math.max(Math.abs(ratio), 1);
}

function multipleOf(divisor: number | bigint, message?: Message): Check {
  return predicate<number | bigint>(
    "multipleOf",
    divisor,
    typeof divisor === "bigint"
      ? (v) => (v as bigint) % divisor === 0n
      : Number.isInteger(divisor)
        ? (v) => (v as number) % divisor === 0
        : (v) => isMultiple(v as number, divisor),
    () => ({ code: "not_multiple_of", divisor }),
    message,
  );
}

export class NumberSchema<In = number> extends Schema<number, In> {
  declare readonly def: CoerceDef;
  constructor(def: CoerceDef, checks?: readonly Check[]) {
    super(def, checks);
  }
  override get typeOf(): string | undefined {
    return this.def.coerce ? undefined : "number";
  }
  type(value: unknown, ctx: Context): unknown {
    let input = value;
    if (this.def.coerce) {
      try {
        input = Number(value);
      } catch {} // Not convertible: reported below as a type issue.
    }
    return typeof input === "number" && Number.isFinite(input)
      ? input
      : report(ctx, { code: "invalid_type", expected: "number" }, input, this.def.message);
  }
  // See ArraySchema.run.
  override run(value: unknown, ctx: Context): unknown {
    const out = this.type(value, ctx);
    return this.checks.length === 0 || out === INVALID ? out : applyChecks(this.checks, out, ctx);
  }
  min(limit: number, message?: Message): this {
    return this.check(minimum("number", limit, true, message));
  }
  max(limit: number, message?: Message): this {
    return this.check(maximum("number", limit, true, message));
  }
  gt(limit: number, message?: Message): this {
    return this.check(minimum("number", limit, false, message));
  }
  lt(limit: number, message?: Message): this {
    return this.check(maximum("number", limit, false, message));
  }
  positive(message?: Message): this {
    return this.gt(0, message);
  }
  negative(message?: Message): this {
    return this.lt(0, message);
  }
  nonnegative(message?: Message): this {
    return this.min(0, message);
  }
  nonpositive(message?: Message): this {
    return this.max(0, message);
  }
  /** Accepts safe integers only. */
  int(message?: Message): this {
    return this.check(
      predicate<number>(
        "int",
        undefined,
        (v) => Number.isSafeInteger(v),
        () => ({ code: "invalid_type", expected: "int" }),
        message,
      ),
    );
  }
  multipleOf(divisor: number, message?: Message): this {
    return this.check(multipleOf(divisor, message));
  }
}

export class BigIntSchema<In = bigint> extends Schema<bigint, In> {
  declare readonly def: CoerceDef;
  constructor(def: CoerceDef, checks?: readonly Check[]) {
    super(def, checks);
  }
  override get typeOf(): string | undefined {
    return this.def.coerce ? undefined : "bigint";
  }
  type(value: unknown, ctx: Context): unknown {
    let input = value;
    if (this.def.coerce) {
      try {
        input = BigInt(value as string);
      } catch {} // Not convertible: reported below as a type issue.
    }
    return typeof input === "bigint"
      ? input
      : report(ctx, { code: "invalid_type", expected: "bigint" }, input, this.def.message);
  }
  min(limit: bigint, message?: Message): this {
    return this.check(minimum("bigint", limit, true, message));
  }
  max(limit: bigint, message?: Message): this {
    return this.check(maximum("bigint", limit, true, message));
  }
  gt(limit: bigint, message?: Message): this {
    return this.check(minimum("bigint", limit, false, message));
  }
  lt(limit: bigint, message?: Message): this {
    return this.check(maximum("bigint", limit, false, message));
  }
  positive(message?: Message): this {
    return this.gt(0n, message);
  }
  negative(message?: Message): this {
    return this.lt(0n, message);
  }
  nonnegative(message?: Message): this {
    return this.min(0n, message);
  }
  nonpositive(message?: Message): this {
    return this.max(0n, message);
  }
  multipleOf(divisor: bigint, message?: Message): this {
    return this.check(multipleOf(divisor, message));
  }
}

export class DateSchema<In = Date> extends Schema<Date, In> {
  declare readonly def: CoerceDef;
  constructor(def: CoerceDef, checks?: readonly Check[]) {
    super(def, checks);
  }
  type(value: unknown, ctx: Context): unknown {
    let input = value;
    if (this.def.coerce) {
      try {
        input = new Date(value as string);
      } catch {} // Not convertible: reported below as a type issue.
    }
    return input instanceof Date && !Number.isNaN(input.getTime())
      ? input
      : report(ctx, { code: "invalid_type", expected: "date" }, input, this.def.message);
  }
  min(limit: Date, message?: Message): this {
    return this.check(minimum("date", limit, true, message));
  }
  max(limit: Date, message?: Message): this {
    return this.check(maximum("date", limit, true, message));
  }
}

export const number = (message?: Message): NumberSchema => new NumberSchema({ message });
export const int = (message?: Message): NumberSchema => number(message).int(message);
export const bigint = (message?: Message): BigIntSchema => new BigIntSchema({ message });
export const date = (message?: Message): DateSchema => new DateSchema({ message });
