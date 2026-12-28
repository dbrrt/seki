// The base class and every schema that its methods create live in one module, which avoids import cycles.
import { applyChecks, applyChecksAsync, type Check, maxLength, minLength, NO_CHECKS } from "./checks.ts";
import {
  type Context,
  createContext,
  INVALID,
  type Issue,
  type Message,
  type ParseParams,
  prefix,
  report,
  type SafeParseResult,
  SekiError,
} from "./core.ts";

export type Infer<S extends Schema> = S["_output"];
export type Input<S extends Schema> = S["_input"];

export type CustomIssue = string | { message?: string; path?: PropertyKey[]; params?: Record<string, unknown> };

export interface RefineContext {
  addIssue(issue: CustomIssue): void;
}

export interface RefineOptions {
  message?: Message;
  path?: PropertyKey[];
}

declare const BRAND: unique symbol;
export interface Brand<B extends PropertyKey> {
  readonly [BRAND]: { readonly [K in B]: true };
}

export interface BaseDef {
  readonly message?: Message | undefined;
}

export interface StandardProps<In, Out> {
  readonly version: 1;
  readonly vendor: "seki";
  readonly validate: (
    value: unknown,
  ) =>
    | { readonly value: Out; readonly issues?: undefined }
    | { readonly issues: readonly Issue[] }
    | Promise<{ readonly value: Out; readonly issues?: undefined } | { readonly issues: readonly Issue[] }>;
  readonly types?: { readonly input: In; readonly output: Out } | undefined;
}

/** Thrown when a synchronous parse meets a promise. */
export class AsyncParseError extends Error {
  constructor() {
    super("A callback returned a promise during a synchronous parse. Use parseAsync or safeParseAsync.");
  }
}

function sync<T>(value: T): T {
  if (value instanceof Promise) {
    value.catch(() => {}); // The caller gets AsyncParseError, not an unhandled rejection too.
    throw new AsyncParseError();
  }
  return value;
}

function refineContext(ctx: Context, input: unknown): RefineContext {
  return {
    addIssue(issue) {
      const { message, path, params } = typeof issue === "string" ? { message: issue } : issue;
      report(ctx, params ? { code: "custom", params } : { code: "custom" }, input, message);
      if (path) (ctx.issues[ctx.issues.length - 1] as Issue).path.push(...path);
    },
  };
}

/** Whether a schema with this `plainType` accepts `value` as it is, which makes calling the schema unnecessary. */
export function isPlain(value: unknown, plainType: string | undefined): boolean {
  return typeof value === plainType && (plainType !== "number" || Number.isFinite(value));
}

export type Run = (value: unknown, ctx: Context) => unknown;

/** Items seen in arrays and records. Lets automatic compilation tell large inputs from small ones. */
export const meter = { items: 0 };

let onParse: ((schema: Schema, items: number) => void) | undefined;

/** Set by `autoCompile` in `jit.ts`. A hook keeps the code generator out of bundles that do not use it. */
export function setParseHook(hook: typeof onParse): void {
  onParse = hook;
}

/** A plain function, because looking up a method costs more here: this code sees every kind of schema. */
function start(schema: Schema, value: unknown, ctx: Context): unknown {
  if (onParse === undefined) return schema.run(value, ctx);
  const before = meter.items;
  const out = schema.run(value, ctx);
  onParse(schema, meter.items - before);
  return out;
}

export abstract class Schema<Out = unknown, In = unknown> {
  /** Type-level only. */
  declare readonly _output: Out;
  /** Type-level only. */
  declare readonly _input: In;
  declare readonly def: BaseDef;
  declare readonly checks: readonly Check[];

  constructor(def: BaseDef, checks: readonly Check[] = NO_CHECKS) {
    this.def = def;
    this.checks = checks;
  }

  /** Validates without running checks. Returns the output or `INVALID`. */
  abstract type(value: unknown, ctx: Context): unknown;

  typeAsync(value: unknown, ctx: Context): unknown {
    return this.type(value, ctx);
  }

  run(value: unknown, ctx: Context): unknown {
    const out = this.type(value, ctx);
    return this.checks.length === 0 || out === INVALID ? out : applyChecks(this.checks, out, ctx);
  }

  async runAsync(value: unknown, ctx: Context): Promise<unknown> {
    const out = await this.typeAsync(value, ctx);
    return this.checks.length === 0 || out === INVALID ? out : applyChecksAsync(this.checks, out, ctx);
  }

  /** Whether an object key with this schema may be missing from the input. */
  get optIn(): boolean {
    return false;
  }

  /** Whether an object key with this schema may be missing from the output. */
  get optOut(): boolean {
    return false;
  }

  /** The only `typeof` that can be accepted, if there is one. Any other input is rejected without side effects. */
  get typeOf(): string | undefined {
    return undefined;
  }

  /** The `typeof` that is enough to accept a value unchanged, if there is one. Numbers must also be finite. */
  get plainType(): string | undefined {
    return this.checks.length === 0 ? this.typeOf : undefined;
  }

  /** The accepted values, when there is a finite set of them. */
  get values(): ReadonlySet<unknown> | undefined {
    return undefined;
  }

  parse(value: unknown, params?: ParseParams): Out {
    const ctx = createContext(params?.errorMap);
    const out = start(this, value, ctx);
    if (out === INVALID) throw new SekiError(ctx.issues);
    return out as Out;
  }

  safeParse(value: unknown, params?: ParseParams): SafeParseResult<Out> {
    const ctx = createContext(params?.errorMap);
    const out = start(this, value, ctx);
    return out === INVALID
      ? { success: false, error: SekiError.withoutStack(ctx.issues) }
      : { success: true, data: out as Out };
  }

  async parseAsync(value: unknown, params?: ParseParams): Promise<Out> {
    const ctx = createContext(params?.errorMap);
    const out = await this.runAsync(value, ctx);
    if (out === INVALID) throw new SekiError(ctx.issues);
    return out as Out;
  }

  async safeParseAsync(value: unknown, params?: ParseParams): Promise<SafeParseResult<Out>> {
    const ctx = createContext(params?.errorMap);
    const out = await this.runAsync(value, ctx);
    return out === INVALID
      ? { success: false, error: SekiError.withoutStack(ctx.issues) }
      : { success: true, data: out as Out };
  }

  get "~standard"(): StandardProps<In, Out> {
    const settle = (r: SafeParseResult<Out>) => (r.success ? { value: r.data } : { issues: r.error.issues });
    return {
      version: 1,
      vendor: "seki",
      validate: (value) => {
        try {
          return settle(this.safeParse(value));
        } catch (error) {
          if (error instanceof AsyncParseError) return this.safeParseAsync(value).then(settle);
          throw error;
        }
      },
    };
  }

  /** Returns a copy of this schema with one more check. */
  check(check: Check): this {
    const Class = this.constructor as new (def: BaseDef, checks: readonly Check[]) => this;
    return new Class(this.def, [...this.checks, check]);
  }

  refine(test: (value: Out) => unknown, options?: Message | RefineOptions): this {
    const { message, path } = typeof options === "object" ? options : { message: options, path: undefined };
    const settle = (passed: unknown, value: unknown, ctx: Context) => {
      if (!passed) {
        report(ctx, { code: "custom" }, value, message);
        if (path) (ctx.issues[ctx.issues.length - 1] as Issue).path.push(...path);
      }
      return value;
    };
    return this.check({
      kind: "refine",
      value: undefined,
      test: undefined,
      run: (value, ctx) => settle(sync(test(value as Out)), value, ctx),
      runAsync: async (value, ctx) => settle(await test(value as Out), value, ctx),
    });
  }

  superRefine(refine: (value: Out, ctx: RefineContext) => void | Promise<void>): this {
    return this.check({
      kind: "refine",
      value: undefined,
      test: undefined,
      run: (value, ctx) => {
        sync(refine(value as Out, refineContext(ctx, value)));
        return value;
      },
      runAsync: async (value, ctx) => {
        await refine(value as Out, refineContext(ctx, value));
        return value;
      },
    });
  }

  optional(): OptionalSchema<this> {
    return new OptionalSchema({ inner: this });
  }

  nullable(): NullableSchema<this> {
    return new NullableSchema({ inner: this });
  }

  nullish(): OptionalSchema<NullableSchema<this>> {
    return this.nullable().optional();
  }

  /** Uses `value` as the output when the input is `undefined`. */
  default(value: Out | (() => Out)): DefaultSchema<this> {
    return new DefaultSchema({ inner: this, value });
  }

  /** Uses `value` as the input when the input is `undefined`. */
  prefault(value: In | (() => In)): PrefaultSchema<this> {
    return new PrefaultSchema({ inner: this, value });
  }

  /** Uses `value` as the output when the input is invalid. */
  catch(value: Out | ((ctx: { issues: Issue[]; input: unknown }) => Out)): CatchSchema<this> {
    return new CatchSchema({ inner: this, value });
  }

  transform<T>(fn: (value: Out, ctx: RefineContext) => T): PipeSchema<this, TransformSchema<Awaited<T>, Out>> {
    return new PipeSchema({ in: this, out: new TransformSchema<Awaited<T>, Out>({ fn: fn as never }) });
  }

  pipe<S extends Schema>(schema: Out extends Input<S> ? S : Schema<unknown, Out>): PipeSchema<this, S> {
    return new PipeSchema({ in: this, out: schema as S });
  }

  array(): ArraySchema<this> {
    return new ArraySchema({ element: this });
  }

  or<S extends Schema>(other: S): UnionSchema<[this, S]> {
    return new UnionSchema({ options: [this, other] });
  }

  and<S extends Schema>(other: S): IntersectionSchema<this, S> {
    return new IntersectionSchema({ left: this, right: other });
  }

  /** Freezes the output. */
  readonly(): ReadonlySchema<this> {
    return new ReadonlySchema({ inner: this });
  }

  /** Marks the output type as nominal. Has no effect at runtime. */
  brand<B extends PropertyKey>(): this & { readonly _output: Out & Brand<B> } {
    return this as this & { readonly _output: Out & Brand<B> };
  }
}

interface InnerDef<S> extends BaseDef {
  readonly inner: S;
}

abstract class Wrapper<S extends Schema, Out, In> extends Schema<Out, In> {
  declare readonly def: InnerDef<S>;

  constructor(def: InnerDef<S>, checks?: readonly Check[]) {
    super(def, checks);
  }

  unwrap(): S {
    return this.def.inner;
  }
}

function withValue(values: ReadonlySet<unknown> | undefined, extra: unknown): ReadonlySet<unknown> | undefined {
  return values && new Set([...values, extra]);
}

export class OptionalSchema<S extends Schema> extends Wrapper<S, Infer<S> | undefined, Input<S> | undefined> {
  override get optIn(): true {
    return true;
  }
  override get optOut(): true {
    return true;
  }
  override get values(): ReadonlySet<unknown> | undefined {
    return withValue(this.def.inner.values, undefined);
  }
  type(value: unknown, ctx: Context): unknown {
    const inner = this.def.inner;
    // An inner default still applies.
    return value === undefined && !inner.optIn ? undefined : inner.run(value, ctx);
  }
  // See ArraySchema.run.
  override run(value: unknown, ctx: Context): unknown {
    const out = this.type(value, ctx);
    return this.checks.length === 0 || out === INVALID ? out : applyChecks(this.checks, out, ctx);
  }
  override typeAsync(value: unknown, ctx: Context): unknown {
    const inner = this.def.inner;
    return value === undefined && !inner.optIn ? undefined : inner.runAsync(value, ctx);
  }
}

export class NullableSchema<S extends Schema> extends Wrapper<S, Infer<S> | null, Input<S> | null> {
  override get optIn(): S["optIn"] {
    return this.def.inner.optIn;
  }
  override get optOut(): S["optOut"] {
    return this.def.inner.optOut;
  }
  override get values(): ReadonlySet<unknown> | undefined {
    return withValue(this.def.inner.values, null);
  }
  type(value: unknown, ctx: Context): unknown {
    return value === null ? null : this.def.inner.run(value, ctx);
  }
  override typeAsync(value: unknown, ctx: Context): unknown {
    return value === null ? null : this.def.inner.runAsync(value, ctx);
  }
}

/** Resolves a default. Plain arrays and objects are copied, so that results never share them. */
function resolve(value: unknown): unknown {
  if (typeof value === "function") return value();
  if (Array.isArray(value)) return [...value];
  if (typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype)
    return { ...value };
  return value;
}

interface ValueDef<S> extends InnerDef<S> {
  readonly value: unknown;
}

type Defined<T> = T extends undefined ? never : T;

export class DefaultSchema<S extends Schema> extends Wrapper<S, Defined<Infer<S>>, Input<S> | undefined> {
  declare readonly def: ValueDef<S>;
  constructor(def: ValueDef<S>, checks?: readonly Check[]) {
    super(def, checks);
  }
  override get optIn(): true {
    return true;
  }
  override get values(): ReadonlySet<unknown> | undefined {
    return withValue(this.def.inner.values, undefined);
  }
  type(value: unknown, ctx: Context): unknown {
    if (value === undefined) return resolve(this.def.value);
    const out = this.def.inner.run(value, ctx);
    return out === undefined ? resolve(this.def.value) : out;
  }
  override async typeAsync(value: unknown, ctx: Context): Promise<unknown> {
    if (value === undefined) return resolve(this.def.value);
    const out = await this.def.inner.runAsync(value, ctx);
    return out === undefined ? resolve(this.def.value) : out;
  }
}

export class PrefaultSchema<S extends Schema> extends Wrapper<S, Infer<S>, Input<S> | undefined> {
  declare readonly def: ValueDef<S>;
  constructor(def: ValueDef<S>, checks?: readonly Check[]) {
    super(def, checks);
  }
  override get optIn(): true {
    return true;
  }
  type(value: unknown, ctx: Context): unknown {
    return this.def.inner.run(value === undefined ? resolve(this.def.value) : value, ctx);
  }
  override typeAsync(value: unknown, ctx: Context): unknown {
    return this.def.inner.runAsync(value === undefined ? resolve(this.def.value) : value, ctx);
  }
}

export class CatchSchema<S extends Schema> extends Wrapper<S, Infer<S>, unknown> {
  declare readonly def: ValueDef<S>;
  constructor(def: ValueDef<S>, checks?: readonly Check[]) {
    super(def, checks);
  }
  override get optIn(): true {
    return true;
  }
  type(value: unknown, ctx: Context): unknown {
    const start = ctx.issues.length;
    const out = this.def.inner.run(value, ctx);
    return out === INVALID ? this.recover(value, ctx, start) : out;
  }
  override async typeAsync(value: unknown, ctx: Context): Promise<unknown> {
    const start = ctx.issues.length;
    const out = await this.def.inner.runAsync(value, ctx);
    return out === INVALID ? this.recover(value, ctx, start) : out;
  }
  private recover(input: unknown, ctx: Context, start: number): unknown {
    const issues = ctx.issues.splice(start);
    const fallback = this.def.value;
    return typeof fallback === "function" ? fallback({ issues, input }) : resolve(fallback);
  }
}

type Frozen<T> =
  T extends Map<infer K, infer V>
    ? ReadonlyMap<K, V>
    : T extends Set<infer V>
      ? ReadonlySet<V>
      : T extends Date
        ? T
        : Readonly<T>;

export class ReadonlySchema<S extends Schema> extends Wrapper<S, Frozen<Infer<S>>, Input<S>> {
  override get optIn(): S["optIn"] {
    return this.def.inner.optIn;
  }
  override get optOut(): S["optOut"] {
    return this.def.inner.optOut;
  }
  override get values(): ReadonlySet<unknown> | undefined {
    return this.def.inner.values;
  }
  type(value: unknown, ctx: Context): unknown {
    return Object.freeze(this.def.inner.run(value, ctx));
  }
  override async typeAsync(value: unknown, ctx: Context): Promise<unknown> {
    return Object.freeze(await this.def.inner.runAsync(value, ctx));
  }
}

interface TransformDef extends BaseDef {
  readonly fn: (value: unknown, ctx: RefineContext) => unknown;
}

export class TransformSchema<Out, In> extends Schema<Out, In> {
  declare readonly def: TransformDef;
  constructor(def: TransformDef, checks?: readonly Check[]) {
    super(def, checks);
  }
  type(value: unknown, ctx: Context): unknown {
    const start = ctx.issues.length;
    const out = sync(this.def.fn(value, refineContext(ctx, value)));
    return ctx.issues.length === start ? out : INVALID;
  }
  override async typeAsync(value: unknown, ctx: Context): Promise<unknown> {
    const start = ctx.issues.length;
    const out = await this.def.fn(value, refineContext(ctx, value));
    return ctx.issues.length === start ? out : INVALID;
  }
}

interface PipeDef<A, B> extends BaseDef {
  readonly in: A;
  readonly out: B;
}

export class PipeSchema<A extends Schema, B extends Schema> extends Schema<Infer<B>, Input<A>> {
  declare readonly def: PipeDef<A, B>;
  constructor(def: PipeDef<A, B>, checks?: readonly Check[]) {
    super(def, checks);
  }
  override get optIn(): A["optIn"] {
    return this.def.in.optIn;
  }
  override get optOut(): B["optOut"] {
    return this.def.out.optOut;
  }
  override get values(): ReadonlySet<unknown> | undefined {
    return this.def.in.values;
  }
  type(value: unknown, ctx: Context): unknown {
    const out = this.def.in.run(value, ctx);
    return out === INVALID ? INVALID : this.def.out.run(out, ctx);
  }
  override async typeAsync(value: unknown, ctx: Context): Promise<unknown> {
    const out = await this.def.in.runAsync(value, ctx);
    return out === INVALID ? INVALID : this.def.out.runAsync(out, ctx);
  }
}

/** Runs schemas concurrently, then reports their issues in order. */
export async function runEach(
  ctx: Context,
  jobs: readonly { schema: Schema; value: unknown; key: PropertyKey }[],
): Promise<unknown[]> {
  const contexts = jobs.map(() => createContext(ctx.errorMap));
  const outs = await Promise.all(jobs.map((job, i) => job.schema.runAsync(job.value, contexts[i] as Context)));
  jobs.forEach((job, i) => {
    const { issues } = contexts[i] as Context;
    prefix(issues, 0, job.key);
    for (const issue of issues) ctx.issues.push(issue);
  });
  return outs;
}

interface ArrayDef<S> extends BaseDef {
  readonly element: S;
}

export class ArraySchema<S extends Schema> extends Schema<Infer<S>[], Input<S>[]> {
  declare readonly def: ArrayDef<S>;
  constructor(def: ArrayDef<S>, checks?: readonly Check[]) {
    super(def, checks);
  }
  get element(): S {
    return this.def.element;
  }
  type(value: unknown, ctx: Context): unknown {
    if (!Array.isArray(value)) return report(ctx, { code: "invalid_type", expected: "array" }, value, this.def.message);
    const element = this.def.element;
    const plain = element.plainType;
    const issues = ctx.issues;
    // Copying first is faster than growing an array. The copy is what gets validated, so a value cannot change in between.
    const out: unknown[] = [...value];
    meter.items += out.length;
    let start = issues.length;
    let valid = true;
    for (let i = 0; i < out.length; i++) {
      const raw = out[i];
      if (isPlain(raw, plain)) continue;
      const item = element.run(raw, ctx);
      if (item === INVALID) {
        prefix(issues, start, i);
        start = issues.length;
        valid = false;
      } else out[i] = item;
    }
    return valid ? out : INVALID;
  }
  // Same as the base method. A separate copy keeps the call to `type` monomorphic, so that it can be inlined.
  override run(value: unknown, ctx: Context): unknown {
    const out = this.type(value, ctx);
    return this.checks.length === 0 || out === INVALID ? out : applyChecks(this.checks, out, ctx);
  }
  override async typeAsync(value: unknown, ctx: Context): Promise<unknown> {
    if (!Array.isArray(value)) return report(ctx, { code: "invalid_type", expected: "array" }, value, this.def.message);
    const outs = await runEach(
      ctx,
      value.map((item, key) => ({ schema: this.def.element, value: item, key })),
    );
    return outs.includes(INVALID) ? INVALID : outs;
  }
  min(limit: number, message?: Message): this {
    return this.check(minLength("array", limit, message));
  }
  max(limit: number, message?: Message): this {
    return this.check(maxLength("array", limit, message));
  }
  length(length: number, message?: Message): this {
    return this.min(length, message).max(length, message);
  }
  nonempty(message?: Message): this {
    return this.min(1, message);
  }
}

type AnyTrue<S, K extends "optIn" | "optOut"> = [Extract<S, { readonly [P in K]: true }>] extends [never]
  ? boolean
  : true;

interface UnionDef<T> extends BaseDef {
  readonly options: T;
}

export class UnionSchema<T extends readonly Schema[]> extends Schema<Infer<T[number]>, Input<T[number]>> {
  declare readonly def: UnionDef<T>;
  declare private types: readonly (string | undefined)[] | undefined;
  constructor(def: UnionDef<T>, checks?: readonly Check[]) {
    super(def, checks);
    this.types = undefined;
  }
  get options(): T {
    return this.def.options;
  }
  override get optIn(): AnyTrue<T[number], "optIn"> {
    return this.def.options.some((o) => o.optIn) as AnyTrue<T[number], "optIn">;
  }
  override get optOut(): AnyTrue<T[number], "optOut"> {
    return this.def.options.some((o) => o.optOut) as AnyTrue<T[number], "optOut">;
  }
  override get values(): ReadonlySet<unknown> | undefined {
    const all = new Set<unknown>();
    for (const option of this.def.options) {
      const values = option.values;
      if (!values) return undefined;
      for (const value of values) all.add(value);
    }
    return all;
  }
  type(value: unknown, ctx: Context): unknown {
    const options = this.def.options;
    const start = ctx.issues.length;
    this.types ??= options.map((option) => option.typeOf);
    const types = this.types;
    const actual = typeof value;
    let errors: Issue[][] | undefined;
    for (let i = 0; i < options.length; i++) {
      // Skipping options of another type avoids building issues that a later match would discard.
      if (types[i] !== undefined && types[i] !== actual) continue;
      const out = (options[i] as Schema).run(value, ctx);
      if (out !== INVALID) return out;
      errors ??= [];
      errors[i] = ctx.issues.splice(start);
    }
    errors ??= [];
    for (let i = 0; i < options.length; i++) {
      if (errors[i]) continue;
      (options[i] as Schema).run(value, ctx);
      errors[i] = ctx.issues.splice(start);
    }
    return report(ctx, { code: "invalid_union", errors }, value, this.def.message);
  }
  override async typeAsync(value: unknown, ctx: Context): Promise<unknown> {
    const errors: Issue[][] = [];
    for (const option of this.def.options) {
      const attempt = createContext(ctx.errorMap);
      const out = await option.runAsync(value, attempt);
      if (out !== INVALID) return out;
      errors.push(attempt.issues);
    }
    return report(ctx, { code: "invalid_union", errors }, value, this.def.message);
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function merge(a: unknown, b: unknown): unknown {
  if (Object.is(a, b)) return a;
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime() ? a : INVALID;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return INVALID;
    const out = a.map((item, i) => merge(item, b[i]));
    return out.includes(INVALID) ? INVALID : out;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const out: Record<string, unknown> = { ...a, ...b };
    for (const key of Object.keys(a)) {
      if (key === "__proto__" || !Object.hasOwn(b, key)) continue;
      const value = merge(a[key], b[key]);
      if (value === INVALID) return INVALID;
      out[key] = value;
    }
    return out;
  }
  return INVALID;
}

interface IntersectionDef<A, B> extends BaseDef {
  readonly left: A;
  readonly right: B;
}

export class IntersectionSchema<A extends Schema, B extends Schema> extends Schema<
  Infer<A> & Infer<B>,
  Input<A> & Input<B>
> {
  declare readonly def: IntersectionDef<A, B>;
  constructor(def: IntersectionDef<A, B>, checks?: readonly Check[]) {
    super(def, checks);
  }
  type(value: unknown, ctx: Context): unknown {
    const left = this.def.left.run(value, ctx);
    return this.join(left, this.def.right.run(value, ctx), value, ctx);
  }
  override async typeAsync(value: unknown, ctx: Context): Promise<unknown> {
    const left = await this.def.left.runAsync(value, ctx);
    return this.join(left, await this.def.right.runAsync(value, ctx), value, ctx);
  }
  /** Merges the results of both sides. */
  join(left: unknown, right: unknown, value: unknown, ctx: Context): unknown {
    if (left === INVALID || right === INVALID) return INVALID;
    const out = merge(left, right);
    return out === INVALID ? report(ctx, { code: "invalid_intersection" }, value, this.def.message) : out;
  }
}
