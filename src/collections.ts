import { applyChecks, type Check, maxSize, minSize } from "./checks.ts";
import { type Context, createContext, INVALID, type Message, prefix, report } from "./core.ts";
import { ObjectSchema } from "./object.ts";
import { type BaseDef, type Infer, type Input, isPlain, meter, runEach, Schema } from "./schema.ts";

// --- Tuples ---

type Items = readonly Schema[];
type TupleOut<T extends Items> = T extends readonly [infer H extends Schema, ...infer R extends Items]
  ? H extends { readonly optOut: true }
    ? [Infer<H>?, ...TupleOut<R>]
    : [Infer<H>, ...TupleOut<R>]
  : [];
type TupleIn<T extends Items> = T extends readonly [infer H extends Schema, ...infer R extends Items]
  ? H extends { readonly optIn: true }
    ? [Input<H>?, ...TupleIn<R>]
    : [Input<H>, ...TupleIn<R>]
  : [];
type RestOf<T> = [T] extends [never] ? [] : T[];

interface TupleDef<T> extends BaseDef {
  readonly items: T;
  readonly rest?: Schema | undefined;
}

export class TupleSchema<T extends Items, RestOut = never, RestIn = RestOut> extends Schema<
  [...TupleOut<T>, ...RestOf<RestOut>],
  [...TupleIn<T>, ...RestOf<RestIn>]
> {
  declare readonly def: TupleDef<T>;
  declare private required: number | undefined;

  constructor(def: TupleDef<T>, checks?: readonly Check[]) {
    super(def, checks);
    this.required = undefined;
  }

  /** Computed on first use, because a lazy item may not be resolvable when the schema is created. */
  private minimum(): number {
    if (this.required === undefined) {
      const { items } = this.def;
      let required = items.length;
      while (required > 0 && (items[required - 1] as Schema).optIn) required--;
      this.required = required;
    }
    return this.required;
  }

  private checkLength(value: unknown, ctx: Context): value is unknown[] {
    const { items, rest, message } = this.def;
    if (!Array.isArray(value)) {
      report(ctx, { code: "invalid_type", expected: "tuple" }, value, message);
      return false;
    }
    if (value.length < this.minimum()) {
      report(ctx, { code: "too_small", origin: "array", minimum: this.minimum(), inclusive: true }, value, message);
      return false;
    }
    if (!rest && value.length > items.length) {
      report(ctx, { code: "too_big", origin: "array", maximum: items.length, inclusive: true }, value, message);
      return false;
    }
    return true;
  }

  private finish(outs: unknown[], length: number): unknown {
    // Missing trailing items stay missing, unless a default filled them.
    while (outs.length > length && outs[outs.length - 1] === undefined) outs.pop();
    return outs;
  }

  type(value: unknown, ctx: Context): unknown {
    if (!this.checkLength(value, ctx)) return INVALID;
    const { items, rest } = this.def;
    const outs: unknown[] = [];
    const count = Math.max(items.length, value.length);
    let start = ctx.issues.length;
    let valid = true;
    for (let i = 0; i < count; i++) {
      const out = ((i < items.length ? items[i] : rest) as Schema).run(value[i], ctx);
      if (out === INVALID) {
        prefix(ctx.issues, start, i);
        start = ctx.issues.length;
        valid = false;
      } else outs.push(out);
    }
    return valid ? this.finish(outs, value.length) : INVALID;
  }

  override async typeAsync(value: unknown, ctx: Context): Promise<unknown> {
    if (!this.checkLength(value, ctx)) return INVALID;
    const { items, rest } = this.def;
    const jobs = Array.from({ length: Math.max(items.length, value.length) }, (_, key) => ({
      schema: (items[key] ?? rest) as Schema,
      value: value[key],
      key,
    }));
    const outs = await runEach(ctx, jobs);
    return outs.includes(INVALID) ? INVALID : this.finish(outs, value.length);
  }

  /** Accepts any number of extra items that match `schema`. */
  rest<S extends Schema>(schema: S): TupleSchema<T, Infer<S>, Input<S>> {
    return new TupleSchema<T, Infer<S>, Input<S>>({ ...this.def, rest: schema }, this.checks);
  }
}

// --- Discriminated unions ---

interface DiscriminatedDef<T> extends BaseDef {
  readonly key: string;
  readonly options: T;
}

function discriminators(schema: Schema, key: string): ReadonlySet<unknown> {
  let values: ReadonlySet<unknown> | undefined;
  if (schema instanceof ObjectSchema) values = (schema.def.shape[key] as Schema | undefined)?.values;
  else if (schema instanceof DiscriminatedUnionSchema) {
    values = new Set(schema.options.flatMap((option: Schema) => [...discriminators(option, key)]));
  }
  if (!values?.size) throw new Error(`Every option needs a literal or enum at discriminator "${key}"`);
  return values;
}

export class DiscriminatedUnionSchema<T extends Items> extends Schema<Infer<T[number]>, Input<T[number]>> {
  declare readonly def: DiscriminatedDef<T>;
  /** Discriminator value to option. */
  declare readonly lookup: ReadonlyMap<unknown, Schema>;

  constructor(def: DiscriminatedDef<T>, checks?: readonly Check[]) {
    super(def, checks);
    const lookup = new Map<unknown, Schema>();
    for (const option of def.options) {
      for (const value of discriminators(option, def.key)) {
        if (lookup.has(value)) throw new Error(`Duplicate discriminator value: ${String(value)}`);
        lookup.set(value, option);
      }
    }
    this.lookup = lookup;
  }
  get options(): T {
    return this.def.options;
  }
  private select(value: unknown, ctx: Context): Schema | undefined {
    const { key, message } = this.def;
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      report(ctx, { code: "invalid_type", expected: "object" }, value, message);
      return undefined;
    }
    const option = this.lookup.get((value as Record<string, unknown>)[key]);
    if (!option) {
      const start = ctx.issues.length;
      report(ctx, { code: "invalid_union", errors: [], discriminator: key }, value, message);
      prefix(ctx.issues, start, key);
    }
    return option;
  }
  type(value: unknown, ctx: Context): unknown {
    const option = this.select(value, ctx);
    return option ? option.run(value, ctx) : INVALID;
  }
  // See ArraySchema.run.
  override run(value: unknown, ctx: Context): unknown {
    const out = this.type(value, ctx);
    return this.checks.length === 0 || out === INVALID ? out : applyChecks(this.checks, out, ctx);
  }
  override typeAsync(value: unknown, ctx: Context): unknown {
    const option = this.select(value, ctx);
    return option ? option.runAsync(value, ctx) : INVALID;
  }
}

// --- Records ---

interface RecordDef<K, V> extends BaseDef {
  readonly key: K;
  readonly value: V;
  readonly partial?: boolean;
}

export class RecordSchema<K extends Schema<string>, V extends Schema, Out, In> extends Schema<Out, In> {
  declare readonly def: RecordDef<K, V>;
  declare private readonly known: ReadonlySet<unknown> | undefined;

  constructor(def: RecordDef<K, V>, checks?: readonly Check[]) {
    super(def, checks);
    this.known = def.key.values;
  }

  /** Reports an issue and returns undefined unless `value` is a plain object. */
  entries(value: unknown, ctx: Context): Record<string, unknown> | undefined {
    if (typeof value === "object" && value !== null) {
      const proto = Object.getPrototypeOf(value);
      if (proto === null || proto === Object.prototype || Object.getPrototypeOf(proto) === null) {
        return value as Record<string, unknown>;
      }
    }
    report(ctx, { code: "invalid_type", expected: "record" }, value, this.def.message);
    return undefined;
  }

  /** The keys to validate. With a finite key schema, those are its values and not the input's keys. */
  inputKeys(input: Record<string, unknown>): string[] {
    if (!this.known) {
      const keys = Object.keys(input);
      return keys.includes("__proto__") ? keys.filter((key) => key !== "__proto__") : keys;
    }
    const known = [...this.known] as string[];
    return this.def.partial ? known.filter((key) => key in input) : known;
  }

  private checkUnknown(input: Record<string, unknown>, ctx: Context): boolean {
    const known = this.known;
    if (!known) return true;
    const keys = Object.keys(input).filter((key) => !known.has(key));
    if (keys.length > 0) report(ctx, { code: "unrecognized_keys", keys }, input, this.def.message);
    return keys.length === 0;
  }

  type(value: unknown, ctx: Context): unknown {
    const input = this.entries(value, ctx);
    if (!input) return INVALID;
    const out: Record<string, unknown> = {};
    const { key: keySchema, value: valueSchema } = this.def;
    const plainKey = keySchema.plainType;
    const plainValue = valueSchema.plainType;
    let valid = true;
    const keys = this.inputKeys(input);
    meter.items += keys.length;
    for (const key of keys) {
      const start = ctx.issues.length;
      const outKey = isPlain(key, plainKey) ? key : keySchema.run(key, ctx);
      if (outKey === INVALID) {
        report(ctx, { code: "invalid_key", issues: ctx.issues.splice(start) }, key);
        prefix(ctx.issues, start, key);
        valid = false;
        continue;
      }
      const raw = input[key];
      const item = isPlain(raw, plainValue) ? raw : valueSchema.run(raw, ctx);
      if (item === INVALID) {
        prefix(ctx.issues, start, key);
        valid = false;
      } else if (outKey !== "__proto__") out[outKey as string] = item;
    }
    return this.checkUnknown(input, ctx) && valid ? out : INVALID;
  }

  override async typeAsync(value: unknown, ctx: Context): Promise<unknown> {
    const input = this.entries(value, ctx);
    if (!input) return INVALID;
    const pairs = await runPairs(
      ctx,
      this.inputKeys(input).map((key) => [key, input[key]]),
      this.def.key,
      this.def.value,
    );
    if (!this.checkUnknown(input, ctx) || !pairs) return INVALID;
    const out: Record<string, unknown> = {};
    for (const [key, item] of pairs) if (key !== "__proto__") out[key as string] = item;
    return out;
  }
}

/** Validates key and value pairs concurrently, then reports their issues in order. */
async function runPairs(
  ctx: Context,
  pairs: [unknown, unknown][],
  keySchema: Schema,
  valueSchema: Schema,
): Promise<[unknown, unknown][] | undefined> {
  const results = await Promise.all(
    pairs.map(async ([key, value]) => {
      const keyCtx = createContext(ctx.errorMap);
      const valueCtx = createContext(ctx.errorMap);
      const outKey = await keySchema.runAsync(key, keyCtx);
      const out = outKey === INVALID ? INVALID : await valueSchema.runAsync(value, valueCtx);
      return { key, outKey, out, keyCtx, valueCtx };
    }),
  );
  let valid = true;
  for (const { key, outKey, out, keyCtx, valueCtx } of results) {
    const start = ctx.issues.length;
    if (outKey === INVALID) report(ctx, { code: "invalid_key", issues: keyCtx.issues }, key);
    else if (out === INVALID) for (const issue of valueCtx.issues) ctx.issues.push(issue);
    else continue;
    prefix(ctx.issues, start, pathKey(key));
    valid = false;
  }
  return valid ? results.map(({ outKey, out }) => [outKey, out]) : undefined;
}

// --- Maps and sets ---

function pathKey(key: unknown): PropertyKey {
  return typeof key === "string" || typeof key === "number" || typeof key === "symbol"
    ? key
    : String(typeof key === "object" ? "[object]" : key);
}

interface MapDef<K, V> extends BaseDef {
  readonly key: K;
  readonly value: V;
}

export class MapSchema<K extends Schema, V extends Schema> extends Schema<
  Map<Infer<K>, Infer<V>>,
  Map<Input<K>, Input<V>>
> {
  declare readonly def: MapDef<K, V>;
  constructor(def: MapDef<K, V>, checks?: readonly Check[]) {
    super(def, checks);
  }
  type(value: unknown, ctx: Context): unknown {
    if (!(value instanceof Map)) return report(ctx, { code: "invalid_type", expected: "map" }, value, this.def.message);
    const out = new Map<unknown, unknown>();
    let valid = true;
    for (const [key, item] of value) {
      const start = ctx.issues.length;
      const outKey = this.def.key.run(key, ctx);
      if (outKey === INVALID) report(ctx, { code: "invalid_key", issues: ctx.issues.splice(start) }, key);
      const outItem = outKey === INVALID ? INVALID : this.def.value.run(item, ctx);
      if (outItem === INVALID) {
        prefix(ctx.issues, start, pathKey(key));
        valid = false;
      } else out.set(outKey, outItem);
    }
    return valid ? out : INVALID;
  }
  override async typeAsync(value: unknown, ctx: Context): Promise<unknown> {
    if (!(value instanceof Map)) return report(ctx, { code: "invalid_type", expected: "map" }, value, this.def.message);
    const pairs = await runPairs(ctx, [...value], this.def.key, this.def.value);
    return pairs ? new Map(pairs) : INVALID;
  }
  min(limit: number, message?: Message): this {
    return this.check(minSize("map", limit, message));
  }
  max(limit: number, message?: Message): this {
    return this.check(maxSize("map", limit, message));
  }
}

interface SetDef<S> extends BaseDef {
  readonly element: S;
}

export class SetSchema<S extends Schema> extends Schema<Set<Infer<S>>, Set<Input<S>>> {
  declare readonly def: SetDef<S>;
  constructor(def: SetDef<S>, checks?: readonly Check[]) {
    super(def, checks);
  }
  type(value: unknown, ctx: Context): unknown {
    if (!(value instanceof Set)) return report(ctx, { code: "invalid_type", expected: "set" }, value, this.def.message);
    const out = new Set<unknown>();
    let valid = true;
    let index = 0;
    for (const item of value) {
      const start = ctx.issues.length;
      const result = this.def.element.run(item, ctx);
      if (result === INVALID) {
        prefix(ctx.issues, start, index);
        valid = false;
      } else out.add(result);
      index++;
    }
    return valid ? out : INVALID;
  }
  override async typeAsync(value: unknown, ctx: Context): Promise<unknown> {
    if (!(value instanceof Set)) return report(ctx, { code: "invalid_type", expected: "set" }, value, this.def.message);
    const outs = await runEach(
      ctx,
      [...value].map((item, key) => ({ schema: this.def.element, value: item, key })),
    );
    return outs.includes(INVALID) ? INVALID : new Set(outs);
  }
  min(limit: number, message?: Message): this {
    return this.check(minSize("set", limit, message));
  }
  max(limit: number, message?: Message): this {
    return this.check(maxSize("set", limit, message));
  }
}

// --- Lazy ---

interface LazyDef<S> extends BaseDef {
  readonly get: () => S;
}

export class LazySchema<S extends Schema> extends Schema<Infer<S>, Input<S>> {
  declare readonly def: LazyDef<S>;
  declare private resolved: S | undefined;
  constructor(def: LazyDef<S>, checks?: readonly Check[]) {
    super(def, checks);
    this.resolved = undefined;
  }
  override get optIn(): S["optIn"] {
    return this.unwrap().optIn;
  }
  override get optOut(): S["optOut"] {
    return this.unwrap().optOut;
  }
  unwrap(): S {
    this.resolved ??= this.def.get();
    return this.resolved;
  }
  type(value: unknown, ctx: Context): unknown {
    return this.unwrap().run(value, ctx);
  }
  override typeAsync(value: unknown, ctx: Context): unknown {
    return this.unwrap().runAsync(value, ctx);
  }
}

// --- Factories ---

export const tuple = <const T extends Items>(items: T, message?: Message): TupleSchema<T> =>
  new TupleSchema({ items, message });

export const discriminatedUnion = <const T extends Items>(
  key: string,
  options: T,
  message?: Message,
): DiscriminatedUnionSchema<T> => new DiscriminatedUnionSchema({ key, options, message });

/** With an enum or literal key schema, every key is required. See `partialRecord`. */
export const record = <K extends Schema<string>, V extends Schema>(
  key: K,
  value: V,
  message?: Message,
): RecordSchema<K, V, Record<Infer<K>, Infer<V>>, Record<Input<K> & string, Input<V>>> =>
  new RecordSchema({ key, value, message });

export const partialRecord = <K extends Schema<string>, V extends Schema>(
  key: K,
  value: V,
  message?: Message,
): RecordSchema<K, V, Partial<Record<Infer<K>, Infer<V>>>, Partial<Record<Input<K> & string, Input<V>>>> =>
  new RecordSchema({ key, value, message, partial: true });

export const map = <K extends Schema, V extends Schema>(key: K, value: V, message?: Message): MapSchema<K, V> =>
  new MapSchema({ key, value, message });

export const set = <S extends Schema>(element: S, message?: Message): SetSchema<S> =>
  new SetSchema({ element, message });

/** Defers building a schema, for recursive types. */
export const lazy = <S extends Schema>(get: () => S): LazySchema<S> => new LazySchema({ get });
