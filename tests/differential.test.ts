import { describe, expect, test } from "vitest";
import * as z from "zod";
import * as seki from "../src/index.ts";
import { compile } from "../src/jit.ts";

// Schemas are built through the part of the API that both libraries share, so the builder is untyped.
// biome-ignore lint/suspicious/noExplicitAny: see above.
type Builder = (s: any) => any;

const POOL: unknown[] = [
  undefined,
  null,
  true,
  false,
  0,
  -0,
  1,
  1.5,
  -1,
  7,
  2 ** 53,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  5n,
  "",
  "a",
  "ab",
  "abcdef",
  " a ",
  "12",
  "a@b.co",
  Symbol.iterator,
  () => {},
  new Date(0),
  new Date(Number.NaN),
  new Map([["a", 1]]),
  new Set([1, "a"]),
  [],
  [1],
  ["a", 1],
  ["a", "b"],
  [1, "a", true],
  [[1]],
  [{ a: "x" }],
  {},
  { a: "x" },
  { a: 1 },
  { a: undefined },
  { a: "x", b: 1 },
  { a: "x", b: 1, c: true },
  { a: "x", b: "y", c: null },
  { a: { a: "x" } },
  { a: ["x", 1] },
  { t: "a", a: "x" },
  { t: "b", b: 2 },
  { t: "b" },
  { t: "z" },
  { t: 1 },
  Object.create(null),
  JSON.parse('{"a":"x","__proto__":{"p":1}}'),
];

const SCHEMAS: Record<string, Builder> = {
  string: (s) => s.string(),
  "string checks": (s) =>
    s
      .string()
      .min(2)
      .max(5)
      .regex(/^[a-z]+$/),
  "string transforms": (s) => s.string().trim().min(1).toUpperCase(),
  email: (s) => s.email(),
  number: (s) => s.number(),
  "number checks": (s) => s.number().min(0).lt(7).multipleOf(0.5),
  boolean: (s) => s.boolean(),
  bigint: (s) => s.bigint().positive(),
  date: (s) => s.date(),
  symbol: (s) => s.symbol(),
  null: (s) => s.null(),
  undefined: (s) => s.undefined(),
  unknown: (s) => s.unknown(),
  never: (s) => s.never(),
  literal: (s) => s.literal(["a", 1, null]),
  "literal NaN-safe": (s) => s.literal([0, undefined]),
  enum: (s) => s.enum(["a", "ab"]),
  "large enum": (s) => s.enum(["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"]),
  optional: (s) => s.string().optional(),
  nullable: (s) => s.number().nullable(),
  nullish: (s) => s.object({ a: s.string() }).nullish(),
  default: (s) => s.string().default("d"),
  "default object": (s) => s.object({ a: s.string().default("d"), b: s.number().optional() }),
  prefault: (s) => s.string().trim().prefault(" p "),
  catch: (s) => s.string().catch("c"),
  "optional default": (s) => s.object({ a: s.string().default("d").optional() }),
  object: (s) => s.object({ a: s.string(), b: s.number().optional() }),
  strict: (s) => s.strictObject({ a: s.string() }),
  loose: (s) => s.looseObject({ a: s.string() }),
  catchall: (s) => s.object({ a: s.string() }).catchall(s.number()),
  nested: (s) => s.object({ a: s.object({ a: s.string().min(2) }) }),
  "object array": (s) => s.array(s.object({ a: s.string() })).min(1),
  "refined object": (s) =>
    s.object({ a: s.string() }).refine((v: { a: string }) => v.a === "x", { message: "no", path: ["a"] }),
  "unknown key": (s) => s.object({ a: s.unknown() }).optional(),
  array: (s) => s.array(s.number()),
  "nested array": (s) => s.array(s.array(s.number())),
  tuple: (s) => s.tuple([s.string(), s.number()]),
  "tuple rest": (s) => s.tuple([s.string()]).rest(s.number()),
  union: (s) => s.union([s.string(), s.number()]),
  "union of objects": (s) => s.union([s.object({ a: s.string() }), s.object({ b: s.number() }), s.null()]),
  "union mixed": (s) => s.union([s.string().transform((v: string) => v.length), s.string().default("x"), s.number()]),
  "discriminated union": (s) =>
    s.discriminatedUnion("t", [
      s.object({ t: s.literal("a"), a: s.string() }),
      s.object({ t: s.literal("b"), b: s.number() }),
    ]),
  intersection: (s) => s.intersection(s.object({ a: s.string() }), s.object({ b: s.number() })),
  record: (s) => s.record(s.string(), s.string()),
  "record enum": (s) => s.record(s.enum(["a", "b"]), s.unknown()),
  map: (s) => s.map(s.string(), s.number()),
  transform: (s) => s.object({ a: s.string().transform((v: string) => v.length) }),
  pipe: (s) => s.string().transform(Number).pipe(s.number().min(5)),
  readonly: (s) => s.array(s.number()).readonly(),
  lazy: (s) => s.lazy(() => s.object({ a: s.string() })),
  "optional in union": (s) => s.object({ a: s.union([s.string().optional(), s.number()]) }),
  "undefined key": (s) => s.object({ a: s.undefined() }),
  "optional then transform": (s) =>
    s.object({
      a: s
        .unknown()
        .optional()
        .transform((v: unknown) => v),
    }),
  "lazy optional": (s) => s.object({ a: s.lazy(() => s.string().optional()) }),
  "record of objects": (s) => s.record(s.string().min(1), s.object({ a: s.string() })),
  "record transformed keys": (s) => s.record(s.string().toUpperCase(), s.unknown()),
  "strict with optional": (s) => s.strictObject({ a: s.string().optional(), b: s.number().optional() }),
  "default container": (s) => s.object({ a: s.array(s.string()).default(["d"]) }),
  "prefault container": (s) => s.object({ a: s.string().default("d") }).prefault({}),
  "catch container": (s) => s.object({ a: s.string() }).catch({ a: "caught" }),
  "readonly container": (s) => s.object({ a: s.array(s.unknown()) }).readonly(),
  "plain fields": (s) => s.object({ a: s.boolean(), b: s.bigint().optional(), c: s.number().nullable().optional() }),
  "array of plain": (s) => s.array(s.string()),
  "coerce number": (s) => s.coerce.number(),
  "coerce boolean": (s) => s.coerce.boolean(),
};

interface Result {
  success: boolean;
  data?: unknown;
  error?: { issues: seki.Issue[] };
  threw?: string;
}

const run = (schema: { safeParse(v: unknown): unknown }, input: unknown): Result => {
  try {
    return schema.safeParse(input) as Result;
  } catch (error) {
    return { success: false, threw: String(error) };
  }
};

/** Documented differences in which issues are reported. Results still have to agree. */
const TUPLES = new Set(["tuple", "tuple rest"]);
/** Zod drops a missing key whose output is `undefined`, although its type says that the key is present. */
const KEEPS_KEY = "optional then transform";
const where = (name: string, r: Result) => {
  if (TUPLES.has(name)) return undefined;
  // Zod also runs length checks on values of the wrong type. Seki only reports the type.
  const issues = r.error?.issues ?? [];
  const first = issues[0]?.code === "invalid_type" && issues[0].path.length === 0;
  return (first ? issues.slice(0, 1) : issues).map((i) => `${i.code} ${i.path.map(String).join(".")}`);
};
const label = (v: unknown) => (typeof v === "object" && v !== null ? JSON.stringify(v) : String(v));

describe.each(Object.entries(SCHEMAS))("%s", (name, build) => {
  const ours = build(seki) as seki.Schema;
  const theirs = build(z);
  const compiled = compile(ours);

  test("agrees with Zod", () => {
    for (const input of POOL) {
      const [a, b] = [run(ours, input), run(theirs, input)];
      expect({ success: a.success, data: a.data, issues: where(name, a) }, label(input)).toEqual({
        success: b.success,
        data: b.data,
        issues: where(name, b),
      });
      if (name !== KEEPS_KEY && a.success && typeof a.data === "object" && a.data)
        expect(Object.keys(a.data), label(input)).toEqual(Object.keys(b.data as object));
    }
  });

  test("compiled agrees with interpreted", () => {
    for (const input of POOL) {
      const [a, b] = [run(compiled, input), run(ours, input)];
      expect({ ...a, error: a.error?.issues }, label(input)).toStrictEqual({ ...b, error: b.error?.issues });
      if (a.success && typeof a.data === "object" && a.data)
        expect(Object.keys(a.data)).toEqual(Object.keys(b.data as object));
    }
  });
});
