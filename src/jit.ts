/**
 * Opt-in code generation. It needs `new Function`, which strict Content Security Policies and some
 * edge runtimes block. `compile` then returns the schema unchanged.
 *
 * Generated code only takes over the paths that accept input. To reject a value, it calls the same
 * schema methods as the interpreter, so both report identical issues.
 *
 * Text from a schema reaches generated code only through `JSON.stringify` or as a reference.
 */
import { applyChecks, type Check } from "./checks.ts";
import { DiscriminatedUnionSchema, LazySchema, RecordSchema, TupleSchema } from "./collections.ts";
import { type Context, INVALID, prefix, report, SekiError } from "./core.ts";
import { BigIntSchema, NumberSchema } from "./number.ts";
import { ObjectSchema } from "./object.ts";
import { BooleanSchema, LiteralSchema, SimpleSchema, UnknownSchema } from "./primitives.ts";
import {
  ArraySchema,
  type BaseDef,
  CatchSchema,
  DefaultSchema,
  type Infer,
  type Input,
  IntersectionSchema,
  NullableSchema,
  OptionalSchema,
  PipeSchema,
  PrefaultSchema,
  ReadonlySchema,
  type Run,
  Schema,
  setParseHook,
  UnionSchema,
} from "./schema.ts";
import { StringSchema } from "./string.ts";

interface CompiledDef extends BaseDef {
  readonly source: Schema;
  readonly run: Run;
}

class CompiledSchema<Out, In> extends Schema<Out, In> {
  declare readonly def: CompiledDef;
  constructor(def: CompiledDef, checks?: readonly Check[]) {
    super(def, checks);
  }
  override get optIn(): boolean {
    return this.def.source.optIn;
  }
  override get optOut(): boolean {
    return this.def.source.optOut;
  }
  override get values(): ReadonlySet<unknown> | undefined {
    return this.def.source.values;
  }
  type(value: unknown, ctx: Context): unknown {
    return this.def.run(value, ctx);
  }
  // See ArraySchema.run.
  override run(value: unknown, ctx: Context): unknown {
    const out = this.def.run(value, ctx);
    return this.checks.length === 0 || out === INVALID ? out : applyChecks(this.checks, out, ctx);
  }
  override typeAsync(value: unknown, ctx: Context): unknown {
    return this.def.source.runAsync(value, ctx);
  }
}

/** An expression that is true only for values that the schema accepts and returns unchanged. */
interface Condition {
  readonly code: string;
  /** Whether the expression is also false for every value that the schema rejects or changes. */
  readonly exact: boolean;
}

const NOT_OBJECT = 'typeof v !== "object" || v === null || Array.isArray(v)';

/** The source text of a primitive, or undefined when it needs a reference. */
function inline(value: unknown): string | undefined {
  if (value === undefined) return "undefined";
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number" && !Number.isNaN(value)) return `(${value})`;
  return undefined;
}

interface Generated {
  readonly run: Run;
  readonly parse: Schema["parse"];
  readonly safeParse: Schema["safeParse"];
}

class Generator {
  private readonly refs: unknown[] = [];
  private readonly names = new Map<unknown, string>();
  private readonly functions = new Map<Schema, string>();
  private readonly bodies: string[] = [];

  generate(schema: Schema): Generated {
    const entry = this.call(schema, "v");
    // A value that a condition accepts needs no context, because nothing can be reported.
    const accepted = this.condition(schema, "v")?.code;
    const refs = this.refs.map((_, i) => `const r${i} = refs[${i}];`).join("\n");
    const context = "const ctx = { issues: [], errorMap: params === undefined ? undefined : params.errorMap };";
    const code = `"use strict";
${refs}
${this.bodies.join("\n")}
return {
  run(v, ctx) { return ${entry}; },
  parse(v, params) {
    ${accepted ? `if (${accepted}) return v;` : ""}
    ${context}
    const o = ${entry};
    if (o === INVALID) throw new SekiError(ctx.issues);
    return o;
  },
  safeParse(v, params) {
    ${accepted ? `if (${accepted}) return { success: true, data: v };` : ""}
    ${context}
    const o = ${entry};
    return o === INVALID ? { success: false, error: SekiError.withoutStack(ctx.issues) } : { success: true, data: o };
  },
};`;
    return new Function("refs", "INVALID", "SekiError", "prefix", "report", "applyChecks", code)(
      this.refs,
      INVALID,
      SekiError,
      prefix,
      report,
      applyChecks,
    ) as Generated;
  }

  private ref(value: unknown): string {
    let name = this.names.get(value);
    if (!name) {
      name = `r${this.refs.push(value) - 1}`;
      this.names.set(value, name);
    }
    return name;
  }

  private checkCondition(check: Check, v: string): string | undefined {
    if (!check.test) return undefined;
    if (typeof check.value === "number") {
      const limit = `(${check.value})`;
      switch (check.kind) {
        case "min":
          return `${v} >= ${limit}`;
        case "max":
          return `${v} <= ${limit}`;
        case "gt":
          return `${v} > ${limit}`;
        case "lt":
          return `${v} < ${limit}`;
        case "minLength":
          return `${v}.length >= ${limit}`;
        case "maxLength":
          return `${v}.length <= ${limit}`;
      }
    }
    return `${this.ref(check.test)}(${v})`;
  }

  private condition(schema: Schema, v: string): Condition | undefined {
    const base = this.typeCondition(schema, v);
    if (!base) return undefined;
    const parts = [base.code];
    for (const check of schema.checks) {
      const code = this.checkCondition(check, v);
      if (!code) return undefined;
      parts.push(code);
    }
    return { code: parts.length === 1 ? base.code : `(${parts.join(" && ")})`, exact: base.exact };
  }

  private typeCondition(schema: Schema, v: string): Condition | undefined {
    if (schema instanceof StringSchema || schema instanceof BooleanSchema || schema instanceof BigIntSchema) {
      if (schema.def.coerce) return undefined;
      const type = schema instanceof StringSchema ? "string" : schema instanceof BooleanSchema ? "boolean" : "bigint";
      return { code: `typeof ${v} === "${type}"`, exact: true };
    }
    if (schema instanceof NumberSchema) {
      return schema.def.coerce
        ? undefined
        : { code: `(typeof ${v} === "number" && Number.isFinite(${v}))`, exact: true };
    }
    if (schema instanceof UnknownSchema) return { code: "true", exact: true };
    if (schema instanceof SimpleSchema) return { code: `${this.ref(schema.def.test)}(${v})`, exact: true };
    if (schema instanceof LiteralSchema) {
      const values = [...schema.def.values].map(inline);
      return values.length > 8 || values.includes(undefined)
        ? { code: `${this.ref(schema.def.values)}.has(${v})`, exact: true }
        : { code: `(${values.map((value) => `${v} === ${value}`).join(" || ") || "false"})`, exact: true };
    }
    if (schema instanceof OptionalSchema || schema instanceof NullableSchema) {
      const inner = schema.unwrap() as Schema;
      if (schema instanceof OptionalSchema && inner.optIn) return undefined;
      const condition = this.condition(inner, v);
      const empty = schema instanceof OptionalSchema ? "undefined" : "null";
      return condition && { code: `(${v} === ${empty} || ${condition.code})`, exact: condition.exact };
    }
    if (schema instanceof DefaultSchema || schema instanceof PrefaultSchema || schema instanceof CatchSchema) {
      const condition = this.condition(schema.unwrap(), v);
      return condition && { code: `(${v} !== undefined && ${condition.code})`, exact: false };
    }
    if (schema instanceof UnionSchema) {
      const conditions = (schema.options as readonly Schema[]).map((option) => this.condition(option, v));
      if (!conditions.every((c) => c?.exact)) return undefined;
      return { code: `(${conditions.map((c) => c?.code).join(" || ") || "false"})`, exact: true };
    }
    return undefined;
  }

  /** An expression that validates `v` and evaluates to the output or `INVALID`. */
  private call(schema: Schema, v: string): string {
    const known = this.functions.get(schema);
    if (known) return `${known}(${v}, ctx)`;
    const condition = this.condition(schema, v);
    if (condition) return `(${condition.code} ? ${v} : ${this.ref(schema)}.run(${v}, ctx))`;
    // Named before its body exists, so that a schema that contains itself calls itself.
    const name = `f${this.functions.size}`;
    this.functions.set(schema, name);
    const body = this.body(schema);
    if (!body) return `${this.ref(schema)}.run(${v}, ctx)`;
    if (schema.checks.length === 0) this.bodies.push(`function ${name}(v, ctx) {\n${body}\n}`);
    else {
      this.bodies.push(
        `function ${name}t(v, ctx) {\n${body}\n}`,
        `function ${name}(v, ctx) { const o = ${name}t(v, ctx); return o === INVALID ? o : applyChecks(${this.ref(schema.checks)}, o, ctx); }`,
      );
    }
    return `${name}(${v}, ctx)`;
  }

  /**
   * Statements that validate `input` into a new variable `output`, and run `onInvalid` if that fails.
   * When a condition accepts the value, nothing else needs to be checked.
   */
  private step(schema: Schema, input: string, output: string, onInvalid: string): string {
    const condition = this.condition(schema, input);
    return condition
      ? `let ${output} = ${input};
if (!(${condition.code})) { ${output} = ${this.ref(schema)}.run(${input}, ctx); if (${output} === INVALID) { ${onInvalid} } }`
      : `const ${output} = ${this.call(schema, input)};\nif (${output} === INVALID) { ${onInvalid} }`;
  }

  /** The body of a function that does what `schema.type` does. */
  private body(schema: Schema): string | undefined {
    if (schema instanceof ObjectSchema) return this.object(schema);
    if (schema instanceof ArraySchema) return this.array(schema);
    if (schema instanceof TupleSchema) return this.tuple(schema);
    if (schema instanceof UnionSchema) return this.union(schema);
    if (schema instanceof DiscriminatedUnionSchema) return this.discriminatedUnion(schema);
    if (schema instanceof NullableSchema) return `return v === null ? null : ${this.call(schema.unwrap(), "v")};`;
    if (schema instanceof ReadonlySchema) return `return Object.freeze(${this.call(schema.unwrap(), "v")});`;
    if (schema instanceof RecordSchema) return this.record(schema);
    if (schema instanceof LazySchema) return `return ${this.ref(lazyRun(schema))}(v, ctx);`;
    if (schema instanceof CompiledSchema) return `return ${this.call(schema.def.source, "v")};`;
    if (schema instanceof IntersectionSchema) {
      const { left, right } = schema.def;
      return `const l = ${this.call(left, "v")};\nreturn ${this.ref(schema)}.join(l, ${this.call(right, "v")}, v, ctx);`;
    }
    if (schema instanceof DefaultSchema) {
      const self = this.ref(schema);
      return `if (v === undefined) return ${self}.type(v, ctx);
const o = ${this.call(schema.unwrap(), "v")};
return o === undefined ? ${self}.type(undefined, ctx) : o;`;
    }
    if (schema instanceof OptionalSchema) {
      const inner = schema.unwrap() as Schema;
      const call = this.call(inner, "v");
      return inner.optIn ? `return ${call};` : `return v === undefined ? undefined : ${call};`;
    }
    if (schema instanceof PipeSchema) {
      return `const o = ${this.call(schema.def.in, "v")};\nreturn o === INVALID ? o : ${this.call(schema.def.out, "o")};`;
    }
    return undefined;
  }

  private object(schema: ObjectSchema<Record<string, Schema>>): string {
    const self = this.ref(schema);
    const { shape, rest } = schema.def;
    const lines = [`if (${NOT_OBJECT}) return ${self}.type(v, ctx);`, "let ok = true, start = ctx.issues.length;"];
    const literal: string[] = [];
    const assignments: string[] = [];
    Object.keys(shape).forEach((name, i) => {
      const field = shape[name] as Schema;
      const key = JSON.stringify(name);
      lines.push(
        `const i${i} = v[${key}];`,
        this.step(field, `i${i}`, `o${i}`, `prefix(ctx.issues, start, ${key}); start = ctx.issues.length; ok = false;`),
      );
      if (!field.optOut) {
        lines.push(
          `if (o${i} === undefined && !(${key} in v) && !${self}.acceptMissing(${i}, {}, ctx)) { start = ctx.issues.length; ok = false; }`,
        );
      }
      // Leading required keys go in an object literal. From the first optional key on, assignments keep the key order.
      if (field.optOut) assignments.push(`if (o${i} !== undefined || ${key} in v) out[${key}] = o${i};`);
      else if (assignments.length > 0) assignments.push(`out[${key}] = o${i};`);
      else literal.push(`${key}: o${i}`);
    });
    if (rest === "strip") lines.push("if (!ok) return INVALID;");
    lines.push(`const out = { ${literal.join(", ")} };`, ...assignments);
    lines.push(
      rest === "strip"
        ? "return out;"
        : `for (const k in v) {
  switch (k) {
    ${Object.keys(shape)
      .map((name) => `case ${JSON.stringify(name)}:`)
      .join(" ")}
      continue;
  }
  return ${self}.runRest(v, out, ctx) && ok ? out : INVALID;
}
return ok ? out : INVALID;`,
    );
    return lines.join("\n");
  }

  /** Only records with an open set of keys. */
  private record(schema: RecordSchema<Schema<string>, Schema, unknown, unknown>): string | undefined {
    const { key, value } = schema.def;
    if (key.values) return undefined;
    const self = this.ref(schema);
    return `const input = ${self}.entries(v, ctx);
if (!input) return INVALID;
const out = {};
let ok = true, start = ctx.issues.length;
for (const k of ${self}.inputKeys(input)) {
  const n = ${this.call(key, "k")};
  if (n === INVALID) {
    report(ctx, { code: "invalid_key", issues: ctx.issues.splice(start) }, k);
    prefix(ctx.issues, start, k); start = ctx.issues.length; ok = false;
    continue;
  }
  const e = input[k];
  const o = ${this.call(value, "e")};
  if (o === INVALID) { prefix(ctx.issues, start, k); start = ctx.issues.length; ok = false; }
  else if (n !== "__proto__") out[n] = o;
}
return ok ? out : INVALID;`;
  }

  private array(schema: ArraySchema<Schema>): string {
    // See ArraySchema.type for the copy.
    return `if (!Array.isArray(v)) return ${this.ref(schema)}.type(v, ctx);
const out = [...v];
let ok = true, start = ctx.issues.length;
for (let i = 0; i < out.length; i++) {
  const e = out[i];
  ${this.step(schema.element, "e", "o", "prefix(ctx.issues, start, i); start = ctx.issues.length; ok = false;")}
  if (o !== e) out[i] = o;
}
return ok ? out : INVALID;`;
  }

  /** Only tuples of a fixed length. */
  private tuple(schema: TupleSchema<readonly Schema[], unknown>): string | undefined {
    const { items, rest } = schema.def;
    if (rest || items.some((item) => item.optIn)) return undefined;
    const lines = [
      `if (!Array.isArray(v) || v.length !== ${items.length}) return ${this.ref(schema)}.type(v, ctx);`,
      "let ok = true, start = ctx.issues.length;",
    ];
    items.forEach((item, i) => {
      lines.push(
        `const i${i} = v[${i}];`,
        this.step(item, `i${i}`, `o${i}`, `prefix(ctx.issues, start, ${i}); start = ctx.issues.length; ok = false;`),
      );
    });
    lines.push(`return ok ? [${items.map((_, i) => `o${i}`).join(", ")}] : INVALID;`);
    return lines.join("\n");
  }

  private union(schema: UnionSchema<readonly Schema[]>): string {
    const lines = ["const start = ctx.issues.length;"];
    const errors = schema.options.map((option, i) => {
      const condition = this.condition(option, "v");
      if (condition?.exact) {
        // Rejecting is free of side effects here, so the issues are only built once every option has failed.
        lines.push(`if (${condition.code}) return v;`);
        return `(${this.ref(option)}.run(v, ctx), ctx.issues.splice(start))`;
      }
      lines.push(
        `const o${i} = ${this.call(option, "v")};`,
        `if (o${i} !== INVALID) return o${i};`,
        `const e${i} = ctx.issues.splice(start);`,
      );
      return `e${i}`;
    });
    lines.push(
      `return report(ctx, { code: "invalid_union", errors: [${errors.join(", ")}] }, v, ${this.ref(schema.def)}.message);`,
    );
    return lines.join("\n");
  }

  private discriminatedUnion(schema: DiscriminatedUnionSchema<readonly Schema[]>): string | undefined {
    const cases: string[] = [];
    for (const [value, option] of schema.lookup) {
      const label = inline(value);
      if (label === undefined) return undefined;
      cases.push(`case ${label}: return ${this.call(option, "v")};`);
    }
    const self = this.ref(schema);
    return `if (${NOT_OBJECT}) return ${self}.type(v, ctx);
switch (v[${JSON.stringify(schema.def.key)}]) {
${cases.join("\n")}
default: return ${self}.type(v, ctx);
}`;
  }
}

function canGenerate(): boolean {
  try {
    new Function("");
    return true;
  } catch {
    return false;
  }
}

/** One result per schema, which also ends the recursion of schemas that contain themselves. */
const cache = new WeakMap<Schema, Generated>();

/** Returns undefined where code generation is blocked. */
function generate(schema: Schema): Generated | undefined {
  let generated = cache.get(schema);
  if (!generated && canGenerate()) {
    generated = new Generator().generate(schema);
    cache.set(schema, generated);
  }
  return generated;
}

/** Compiles a lazy schema on first use, when the schemas it refers to exist. */
function lazyRun(schema: LazySchema<Schema>): Run {
  let run: Run | undefined;
  return (value, ctx) => {
    if (!run) {
      const inner = schema.unwrap();
      run = generate(inner)?.run ?? ((v, c) => inner.run(v, c));
    }
    return run(value, ctx);
  };
}

/**
 * Gives one schema its own generated `parse` and `safeParse`. Every schema shares the inherited methods, so the
 * engine cannot specialize those. Copies of the schema, such as `schema.min(1)`, do not get the generated methods.
 */
function accelerate(schema: Schema, { parse, safeParse }: Generated): void {
  Object.defineProperty(schema, "parse", { value: parse, configurable: true, writable: true });
  Object.defineProperty(schema, "safeParse", { value: safeParse, configurable: true, writable: true });
}

/** Returns a faster schema with the same behavior. Call it once per schema, not per parse. */
export function compile<S extends Schema>(schema: S): Schema<Infer<S>, Input<S>> {
  let generated: Generated | undefined;
  try {
    generated = generate(schema);
    if (!generated) return schema as Schema<Infer<S>, Input<S>>;
  } catch (error) {
    // The schema refers to a variable that is still being initialized, usually its own. Generate on first use.
    if (!(error instanceof ReferenceError)) throw error;
  }
  if (generated) {
    const compiled = new CompiledSchema<Infer<S>, Input<S>>({ source: schema, run: generated.run });
    accelerate(compiled, generated);
    return compiled;
  }
  let run: Run | undefined;
  const deferred: Schema<Infer<S>, Input<S>> = new CompiledSchema<Infer<S>, Input<S>>({
    source: schema,
    run: (value, ctx) => {
      if (!run) {
        const late = generate(schema);
        if (late) accelerate(deferred, late);
        run = late?.run ?? ((v, c) => schema.run(v, c));
      }
      return run(value, ctx);
    },
  });
  return deferred;
}

/** Compiling costs roughly what it saves over this many parses of a small object, or over this many items. */
const HOT = 100;

/** How much each schema has been used. `Infinity` marks schemas that are done or cannot be compiled. */
const uses = new WeakMap<Schema, number>();

function countUse(schema: Schema, items: number): void {
  const total = (uses.get(schema) ?? 0) + 1 + items;
  uses.set(schema, total > HOT ? Number.POSITIVE_INFINITY : total);
  if (total <= HOT || total === Number.POSITIVE_INFINITY || !Object.isExtensible(schema)) return;
  try {
    const generated = generate(schema);
    if (generated) accelerate(schema, generated);
    else setParseHook(undefined); // Blocked for this schema means blocked for all of them.
  } catch (error) {
    if (!(error instanceof ReferenceError)) throw error;
    uses.set(schema, 0); // It refers to a variable that is not initialized yet. Try again later.
  }
}

/**
 * Compiles every schema on its own once it has been used often, instead of calling `compile` on each one.
 * Large inputs count as more use. Schemas that are rarely used are never compiled.
 * Call it once, when the application starts.
 */
export function autoCompile(enabled = true): void {
  setParseHook(enabled && canGenerate() ? countUse : undefined);
}
