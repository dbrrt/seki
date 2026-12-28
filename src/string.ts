import { applyChecks, type Check, maxLength, minLength, overwrite, predicate } from "./checks.ts";
import { type Context, INVALID, type Message, report } from "./core.ts";
import type { CoerceDef } from "./primitives.ts";
import { Schema } from "./schema.ts";

export function format(name: string, test: (value: string) => boolean, message?: Message): Check {
  return predicate("format", name, test, () => ({ code: "invalid_format", format: name }), message);
}

export class StringSchema<In = string> extends Schema<string, In> {
  declare readonly def: CoerceDef;
  constructor(def: CoerceDef, checks?: readonly Check[]) {
    super(def, checks);
  }
  override get typeOf(): string | undefined {
    return this.def.coerce ? undefined : "string";
  }
  type(value: unknown, ctx: Context): unknown {
    let input = value;
    if (this.def.coerce) {
      try {
        input = String(value);
      } catch {} // Not convertible: reported below as a type issue.
    }
    return typeof input === "string"
      ? input
      : report(ctx, { code: "invalid_type", expected: "string" }, input, this.def.message);
  }
  // See ArraySchema.run.
  override run(value: unknown, ctx: Context): unknown {
    const out = this.type(value, ctx);
    return this.checks.length === 0 || out === INVALID ? out : applyChecks(this.checks, out, ctx);
  }
  min(limit: number, message?: Message): this {
    return this.check(minLength("string", limit, message));
  }
  max(limit: number, message?: Message): this {
    return this.check(maxLength("string", limit, message));
  }
  length(length: number, message?: Message): this {
    return this.min(length, message).max(length, message);
  }
  nonempty(message?: Message): this {
    return this.min(1, message);
  }
  regex(pattern: RegExp, message?: Message): this {
    // Global and sticky patterns keep state between calls, so they are copied without those flags.
    const stateless = /[gy]/.test(pattern.flags)
      ? new RegExp(pattern.source, pattern.flags.replace(/[gy]/g, ""))
      : pattern;
    return this.check(format("regex", (v) => stateless.test(v), message));
  }
  startsWith(text: string, message?: Message): this {
    return this.check(format("starts_with", (v) => v.startsWith(text), message));
  }
  endsWith(text: string, message?: Message): this {
    return this.check(format("ends_with", (v) => v.endsWith(text), message));
  }
  includes(text: string, message?: Message): this {
    return this.check(format("includes", (v) => v.includes(text), message));
  }
  trim(): this {
    return this.check(overwrite<string>("trim", (v) => v.trim()));
  }
  toLowerCase(): this {
    return this.check(overwrite<string>("toLowerCase", (v) => v.toLowerCase()));
  }
  toUpperCase(): this {
    return this.check(overwrite<string>("toUpperCase", (v) => v.toUpperCase()));
  }
  normalize(form?: "NFC" | "NFD" | "NFKC" | "NFKD"): this {
    return this.check(overwrite<string>("normalize", (v) => v.normalize(form)));
  }
}

export const string = (message?: Message): StringSchema => new StringSchema({ message });
