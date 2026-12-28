import { applyChecks, type Check } from "./checks.ts";
import { type Context, INVALID, type Message, prefix, report } from "./core.ts";
import { EnumSchema, UnknownSchema } from "./primitives.ts";
import { type BaseDef, type Infer, type Input, isPlain, OptionalSchema, runEach, Schema } from "./schema.ts";

export type Shape = Readonly<Record<string, Schema>>;

type Flatten<T> = { [K in keyof T]: T[K] } & {};

type Output<S extends Shape> = Flatten<
  { -readonly [K in keyof S as S[K] extends { readonly optOut: true } ? never : K]: Infer<S[K]> } & {
    -readonly [K in keyof S as S[K] extends { readonly optOut: true } ? K : never]?: Infer<S[K]>;
  }
>;

type InputOf<S extends Shape> = Flatten<
  { -readonly [K in keyof S as S[K] extends { readonly optIn: true } ? never : K]: Input<S[K]> } & {
    -readonly [K in keyof S as S[K] extends { readonly optIn: true } ? K : never]?: Input<S[K]>;
  }
>;

// With a catchall, TypeScript cannot say "every other key", so the index signature must also fit the known keys.
type WithRest<T, R> = [R] extends [never] ? T : Flatten<T & { [key: string]: R | T[keyof T] }>;

type Mask<S> = { readonly [K in keyof S]?: true };
type Extend<A, B> = Flatten<Omit<A, keyof B> & B>;
type PartialShape<S extends Shape, K> = { [P in keyof S]: P extends K ? OptionalSchema<S[P]> : S[P] };
type Unoptional<S extends Schema> = S extends OptionalSchema<infer I> ? Unoptional<I> : S;
type RequiredShape<S extends Shape, K> = { [P in keyof S]: P extends K ? Unoptional<S[P]> : S[P] };

interface ObjectDef<S extends Shape> extends BaseDef {
  readonly shape: S;
  /** What to do with keys that are not in the shape: drop them, reject them, or validate them. */
  readonly rest: "strip" | "strict" | Schema;
}

export class ObjectSchema<S extends Shape, RestOut = never, RestIn = RestOut> extends Schema<
  WithRest<Output<S>, RestOut>,
  WithRest<InputOf<S>, RestIn>
> {
  declare readonly def: ObjectDef<S>;
  declare private readonly keys: readonly string[];
  declare private readonly fields: readonly Schema[];
  declare private readonly plain: readonly (string | undefined)[];
  declare private readonly known: ReadonlySet<string>;
  declare private optionals: readonly boolean[] | undefined;

  constructor(def: ObjectDef<S>, checks?: readonly Check[]) {
    super(def, checks);
    this.keys = Object.keys(def.shape);
    // Assigning this key would change the prototype of the output.
    if (this.keys.includes("__proto__")) throw new Error('"__proto__" cannot be used as an object key');
    this.fields = this.keys.map((key) => def.shape[key] as Schema);
    this.plain = this.fields.map((field) => field.plainType);
    this.known = new Set(this.keys);
    this.optionals = undefined;
  }

  get shape(): S {
    return this.def.shape;
  }

  type(value: unknown, ctx: Context): unknown {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return this.wrongType(value, ctx);
    const input = value as Record<string, unknown>;
    const { keys, fields, plain } = this;
    const issues = ctx.issues;
    const out: Record<string, unknown> = {};
    let start = issues.length;
    let valid = true;
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i] as string;
      const raw = input[key];
      if (isPlain(raw, plain[i])) {
        out[key] = raw;
        continue;
      }
      const item = (fields[i] as Schema).run(raw, ctx);
      if (item === INVALID) {
        prefix(issues, start, key);
        start = issues.length;
        valid = false;
      } else if (item !== undefined || key in input) out[key] = item;
      else if (!this.acceptMissing(i, out, ctx)) {
        start = issues.length;
        valid = false;
      }
    }
    if (this.def.rest !== "strip" && !this.runRest(input, out, ctx)) valid = false;
    return valid ? out : INVALID;
  }

  // See ArraySchema.run.
  override run(value: unknown, ctx: Context): unknown {
    const out = this.type(value, ctx);
    return this.checks.length === 0 || out === INVALID ? out : applyChecks(this.checks, out, ctx);
  }

  /** Handles a missing key whose schema returned `undefined`. Returns whether the key may be missing. */
  acceptMissing(index: number, out: Record<string, unknown>, ctx: Context): boolean {
    // Computed on first use, because a lazy field may not be resolvable when the schema is created.
    this.optionals ??= this.fields.map((field) => field.optOut);
    if (this.optionals[index]) return true;
    const key = this.keys[index] as string;
    const field = this.fields[index] as Schema;
    if (field.optIn) {
      out[key] = undefined;
      return true;
    }
    const start = ctx.issues.length;
    report(ctx, { code: "invalid_type", expected: "nonoptional" }, undefined, field.def.message);
    prefix(ctx.issues, start, key);
    return false;
  }

  /** Handles the keys that are not in the shape. Returns whether they are valid. */
  runRest(input: Record<string, unknown>, out: Record<string, unknown>, ctx: Context): boolean {
    const rest = this.def.rest;
    if (rest === "strip" || !this.hasExtraKeys(input)) return true;
    const extra = this.extraKeys(input);
    if (rest === "strict") return this.checkStrict(extra, input, ctx);
    let valid = true;
    for (const key of extra) {
      if (key === "__proto__") continue;
      const start = ctx.issues.length;
      const item = rest.run(input[key], ctx);
      if (item === INVALID) {
        prefix(ctx.issues, start, key);
        valid = false;
      } else out[key] = item;
    }
    return valid;
  }

  override async typeAsync(value: unknown, ctx: Context): Promise<unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return this.wrongType(value, ctx);
    const input = value as Record<string, unknown>;
    const rest = this.def.rest;
    const jobs = this.keys.map((key, i) => ({ schema: this.fields[i] as Schema, value: input[key], key }));
    if (typeof rest === "object") {
      for (const key of this.extraKeys(input)) {
        if (key !== "__proto__") jobs.push({ schema: rest, value: input[key], key });
      }
    }
    const outs = await runEach(ctx, jobs);
    const out: Record<string, unknown> = {};
    let valid = !outs.includes(INVALID);
    jobs.forEach(({ key }, i) => {
      if (outs[i] !== undefined || key in input) out[key] = outs[i];
      else if (!this.acceptMissing(i, out, ctx)) valid = false;
    });
    if (rest === "strict" && !this.checkStrict(this.extraKeys(input), input, ctx)) valid = false;
    return valid ? out : INVALID;
  }

  private wrongType(value: unknown, ctx: Context): typeof INVALID {
    return report(ctx, { code: "invalid_type", expected: "object" }, value, this.def.message);
  }

  /** May also return true because of inherited keys, which `extraKeys` then leaves out. */
  private hasExtraKeys(input: Record<string, unknown>): boolean {
    for (const key in input) if (!this.known.has(key)) return true;
    return false;
  }

  private extraKeys(input: Record<string, unknown>): string[] {
    return Object.keys(input).filter((key) => !this.known.has(key));
  }

  private checkStrict(extra: string[], input: unknown, ctx: Context): boolean {
    if (extra.length === 0) return true;
    report(ctx, { code: "unrecognized_keys", keys: extra }, input, this.def.message);
    return false;
  }

  /** Rejects unknown keys. */
  strict(): ObjectSchema<S> {
    return new ObjectSchema({ ...this.def, rest: "strict" }, this.checks);
  }
  /** Drops unknown keys. This is the default. */
  strip(): ObjectSchema<S> {
    return new ObjectSchema({ ...this.def, rest: "strip" }, this.checks);
  }
  /** Keeps unknown keys without validating them. */
  loose(): ObjectSchema<S, unknown> {
    return new ObjectSchema<S, unknown>({ ...this.def, rest: new UnknownSchema({}) }, this.checks);
  }
  /** Validates unknown keys with `schema`. */
  catchall<C extends Schema>(schema: C): ObjectSchema<S, Infer<C>, Input<C>> {
    return new ObjectSchema<S, Infer<C>, Input<C>>({ ...this.def, rest: schema }, this.checks);
  }

  extend<T extends Shape>(shape: T): ObjectSchema<Extend<S, T>, RestOut, RestIn> {
    return this.derive({ ...this.def.shape, ...shape });
  }
  pick<const M extends Mask<S>>(
    mask: M & Record<Exclude<keyof M, keyof S>, never>,
  ): ObjectSchema<Pick<S, keyof S & keyof M>, RestOut, RestIn> {
    const picked = this.masked(mask);
    return this.derive(this.mapShape((key, field) => (picked.has(key) ? field : undefined)));
  }
  omit<const M extends Mask<S>>(
    mask: M & Record<Exclude<keyof M, keyof S>, never>,
  ): ObjectSchema<Omit<S, keyof M>, RestOut, RestIn> {
    const omitted = this.masked(mask);
    return this.derive(this.mapShape((key, field) => (omitted.has(key) ? undefined : field)));
  }
  /** Makes every key optional, or only the keys in `mask`. */
  partial(): ObjectSchema<PartialShape<S, keyof S>, RestOut, RestIn>;
  partial<const M extends Mask<S>>(
    mask: M & Record<Exclude<keyof M, keyof S>, never>,
  ): ObjectSchema<PartialShape<S, keyof M>, RestOut, RestIn>;
  partial(mask?: Mask<S>): unknown {
    const chosen = this.masked(mask);
    return this.derive(this.mapShape((key, field) => (chosen.has(key) ? field.optional() : field)));
  }
  /** Undoes `optional()` on every key, or only on the keys in `mask`. */
  required(): ObjectSchema<RequiredShape<S, keyof S>, RestOut, RestIn>;
  required<const M extends Mask<S>>(
    mask: M & Record<Exclude<keyof M, keyof S>, never>,
  ): ObjectSchema<RequiredShape<S, keyof M>, RestOut, RestIn>;
  required(mask?: Mask<S>): unknown {
    const chosen = this.masked(mask);
    return this.derive(
      this.mapShape((key, field) => {
        let inner = field;
        while (chosen.has(key) && inner instanceof OptionalSchema) inner = inner.unwrap();
        return inner;
      }),
    );
  }
  keyof(): EnumSchema<{ [K in keyof S & string]: K }> {
    const entries = Object.fromEntries(this.keys.map((key) => [key, key])) as { [K in keyof S & string]: K };
    return new EnumSchema({ entries, values: new Set(this.keys) });
  }

  private masked(mask: Mask<S> | undefined): Set<string> {
    if (!mask) return new Set(this.keys);
    for (const key of Object.keys(mask)) {
      if (!Object.hasOwn(this.def.shape, key)) throw new Error(`Unknown key in mask: "${key}"`);
    }
    return new Set(Object.keys(mask).filter((key) => mask[key as keyof S]));
  }
  private mapShape(fn: (key: string, field: Schema) => Schema | undefined): Shape {
    const shape: Record<string, Schema> = {};
    this.keys.forEach((key, i) => {
      const field = fn(key, this.fields[i] as Schema);
      if (field) shape[key] = field;
    });
    return shape;
  }
  private derive<T>(shape: Shape): T {
    // A refinement may depend on a key that the new shape changes, so it is not carried over silently.
    if (this.checks.length > 0)
      throw new Error("Cannot derive from an object schema with refinements. Derive first, then refine.");
    return new ObjectSchema({ ...this.def, shape }) as T;
  }
}

export const object = <const S extends Shape>(shape: S, message?: Message): ObjectSchema<S> =>
  new ObjectSchema({ shape, rest: "strip", message });
export const strictObject = <const S extends Shape>(shape: S, message?: Message): ObjectSchema<S> =>
  new ObjectSchema({ shape, rest: "strict", message });
export const looseObject = <const S extends Shape>(shape: S, message?: Message): ObjectSchema<S, unknown> =>
  object(shape, message).loose();
