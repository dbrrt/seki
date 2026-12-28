import { applyChecks, type Check } from "./checks.ts";
import { type Context, INVALID, type Message, report } from "./core.ts";
import { type BaseDef, Schema } from "./schema.ts";

export interface CoerceDef extends BaseDef {
  readonly coerce?: boolean;
}

export class BooleanSchema<In = boolean> extends Schema<boolean, In> {
  declare readonly def: CoerceDef;
  constructor(def: CoerceDef, checks?: readonly Check[]) {
    super(def, checks);
  }
  override get typeOf(): string | undefined {
    return this.def.coerce ? undefined : "boolean";
  }
  type(value: unknown, ctx: Context): unknown {
    const input = this.def.coerce ? Boolean(value) : value;
    return typeof input === "boolean"
      ? input
      : report(ctx, { code: "invalid_type", expected: "boolean" }, input, this.def.message);
  }
}

interface SimpleDef extends BaseDef {
  readonly expected: string;
  readonly test: (value: unknown) => boolean;
}

/** A type that is fully described by a predicate, such as `symbol` or `instanceof`. */
export class SimpleSchema<T> extends Schema<T, T> {
  declare readonly def: SimpleDef;
  constructor(def: SimpleDef, checks?: readonly Check[]) {
    super(def, checks);
  }
  type(value: unknown, ctx: Context): unknown {
    return this.def.test(value)
      ? value
      : report(ctx, { code: "invalid_type", expected: this.def.expected }, value, this.def.message);
  }
}

export class UnknownSchema extends Schema<unknown, unknown> {
  type(value: unknown): unknown {
    return value;
  }
}

type LiteralValue = string | number | bigint | boolean | null | undefined;

interface LiteralDef extends BaseDef {
  readonly values: ReadonlySet<unknown>;
}

export class LiteralSchema<T> extends Schema<T, T> {
  declare readonly def: LiteralDef;
  declare private readonly first: unknown;
  constructor(def: LiteralDef, checks?: readonly Check[]) {
    super(def, checks);
    this.first = def.values.values().next().value;
  }
  override get values(): ReadonlySet<unknown> {
    return this.def.values;
  }
  // See ArraySchema.run.
  override run(value: unknown, ctx: Context): unknown {
    const out = this.type(value, ctx);
    return this.checks.length === 0 || out === INVALID ? out : applyChecks(this.checks, out, ctx);
  }
  type(value: unknown, ctx: Context): unknown {
    // Most literals have one value, which is cheaper to compare than to look up.
    if (value === this.first && this.def.values.size > 0) return value;
    return this.def.values.has(value)
      ? value
      : report(ctx, { code: "invalid_value", values: [...this.def.values] }, value, this.def.message);
  }
}

export type EnumLike = Readonly<Record<string, string | number>>;

interface EnumDef<E> extends LiteralDef {
  readonly entries: E;
}

function enumValues(entries: EnumLike): (string | number)[] {
  // Numeric TypeScript enums also map each value back to its name. Those entries are not members.
  return Object.keys(entries)
    .filter((key) => typeof entries[entries[key] as string] !== "number")
    .map((key) => entries[key] as string | number);
}

export class EnumSchema<E extends EnumLike> extends LiteralSchema<E[keyof E]> {
  declare readonly def: EnumDef<E>;
  constructor(def: EnumDef<E>, checks?: readonly Check[]) {
    super(def, checks);
  }
  get enum(): E {
    return this.def.entries;
  }
  get options(): E[keyof E][] {
    return [...this.def.values] as E[keyof E][];
  }
  extract<const K extends keyof E>(keys: readonly K[]): EnumSchema<Pick<E, K> & EnumLike> {
    return this.only((key) => keys.includes(key as K)) as unknown as EnumSchema<Pick<E, K> & EnumLike>;
  }
  exclude<const K extends keyof E>(keys: readonly K[]): EnumSchema<Omit<E, K> & EnumLike> {
    return this.only((key) => !keys.includes(key as K)) as unknown as EnumSchema<Omit<E, K> & EnumLike>;
  }
  private only(keep: (key: string) => boolean): EnumSchema<EnumLike> {
    const entries = Object.fromEntries(Object.entries(this.def.entries).filter(([key]) => keep(key)));
    return new EnumSchema({ entries, values: new Set(enumValues(entries)), message: this.def.message });
  }
}

export const boolean = (message?: Message): BooleanSchema => new BooleanSchema({ message });

const simple = <T>(expected: string, test: (value: unknown) => boolean, message?: Message): SimpleSchema<T> =>
  new SimpleSchema<T>({ expected, test, message });

export const symbol = (message?: Message): SimpleSchema<symbol> =>
  simple("symbol", (v) => typeof v === "symbol", message);
export const nan = (message?: Message): SimpleSchema<number> => simple("NaN", (v) => Number.isNaN(v), message);
export const never = (message?: Message): SimpleSchema<never> => simple("never", () => false, message);
export const unknown = (): UnknownSchema => new UnknownSchema({});

class NullSchema extends SimpleSchema<null> {
  override get values(): ReadonlySet<unknown> {
    return new Set([null]);
  }
}
class UndefinedSchema<T> extends SimpleSchema<T> {
  override get values(): ReadonlySet<unknown> {
    return new Set([undefined]);
  }
}

const null_ = (message?: Message): SimpleSchema<null> =>
  new NullSchema({ expected: "null", test: (v) => v === null, message });
const undefined_ = (message?: Message): SimpleSchema<undefined> =>
  new UndefinedSchema<undefined>({ expected: "undefined", test: (v) => v === undefined, message });
const void_ = (message?: Message): SimpleSchema<void> =>
  new UndefinedSchema<void>({ expected: "void", test: (v) => v === undefined, message });

export function literal<const T extends LiteralValue>(value: T | readonly T[], message?: Message): LiteralSchema<T> {
  return new LiteralSchema<T>({ values: new Set(Array.isArray(value) ? value : [value]), message });
}

function enum_<const T extends readonly string[]>(values: T, message?: Message): EnumSchema<{ [K in T[number]]: K }>;
function enum_<const E extends EnumLike>(entries: E, message?: Message): EnumSchema<E>;
function enum_(input: readonly string[] | EnumLike, message?: Message): EnumSchema<EnumLike> {
  const entries = Array.isArray(input)
    ? (Object.fromEntries(input.map((v: string) => [v, v])) as EnumLike)
    : (input as EnumLike);
  return new EnumSchema({ entries, values: new Set(enumValues(entries)), message });
}

function instanceof_<T>(Class: abstract new (...args: never[]) => T, message?: Message): SimpleSchema<T> {
  return simple(Class.name || "instance", (v) => v instanceof Class, message);
}

export { enum_ as enum, instanceof_ as instanceof, null_ as null, undefined_ as undefined, void_ as void };
