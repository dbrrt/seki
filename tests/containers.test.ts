import { describe, expect, test } from "vitest";
import * as s from "../src/index.ts";

const issues = (schema: s.Schema, input: unknown) =>
  schema.safeParse(input).error?.issues.map((i) => [i.code, i.path.join(".")]) ?? [];

describe("objects", () => {
  const User = s.object({ name: s.string(), age: s.number().optional() });
  test("strips unknown keys into a new object", () => {
    const input = { name: "a", extra: 1 };
    const out = User.parse(input);
    expect(out).toEqual({ name: "a" });
    expect(out).not.toBe(input);
    expect(input).toEqual({ name: "a", extra: 1 });
  });
  test("missing and undefined optional keys stay distinct", () => {
    expect("age" in User.parse({ name: "a" })).toBe(false);
    expect("age" in User.parse({ name: "a", age: undefined })).toBe(true);
    expect(issues(s.object({ x: s.unknown() }), {})).toEqual([["invalid_type", "x"]]);
    expect("x" in s.object({ x: s.unknown() }).parse({ x: undefined })).toBe(true);
    expect(s.object({ x: s.lazy(() => s.string().optional()) }).parse({})).toEqual({});
  });
  test("collects nested issues with paths", () => {
    const schema = s.object({ a: s.object({ b: s.array(s.number()) }), c: s.string() });
    expect(issues(schema, { a: { b: [1, "x", "y"] } })).toEqual([
      ["invalid_type", "a.b.1"],
      ["invalid_type", "a.b.2"],
      ["invalid_type", "c"],
    ]);
  });
  test("rejects non-objects", () => {
    for (const v of [null, [], "a", 1, undefined, () => {}]) expect(User.safeParse(v).success).toBe(false);
  });
  test("strict, loose, catchall", () => {
    const o = s.object({ a: s.number() });
    expect(o.strict().safeParse({ a: 1, b: 2, c: 3 }).error?.issues).toMatchObject([
      { code: "unrecognized_keys", keys: ["b", "c"], path: [] },
    ]);
    expect(o.strict().parse({ a: 1 })).toEqual({ a: 1 });
    expect(o.loose().parse({ a: 1, b: 2 })).toEqual({ a: 1, b: 2 });
    expect(o.catchall(s.string()).parse({ a: 1, b: "x" })).toEqual({ a: 1, b: "x" });
    expect(issues(o.catchall(s.string()), { a: 1, b: 2 })).toEqual([["invalid_type", "b"]]);
    expect(o.strict().strip().parse({ a: 1, b: 2 })).toEqual({ a: 1 });
    expect(s.strictObject({}).safeParse({ x: 1 }).success).toBe(false);
    expect(s.looseObject({}).parse({ x: 1 })).toEqual({ x: 1 });
  });
  test("derivation", () => {
    const o = s.object({ a: s.string(), b: s.number() });
    expect(Object.keys(o.pick({ a: true }).shape)).toEqual(["a"]);
    expect(Object.keys(o.omit({ a: true }).shape)).toEqual(["b"]);
    expect(o.extend({ b: s.string(), c: s.null() }).parse({ a: "", b: "", c: null })).toEqual({
      a: "",
      b: "",
      c: null,
    });
    expect(o.partial().parse({})).toEqual({});
    expect(o.partial({ a: true }).safeParse({}).success).toBe(false);
    expect(o.partial().required().safeParse({ a: "a", b: undefined }).success).toBe(false);
    expect(o.partial().required({ a: true }).parse({ a: "a" })).toEqual({ a: "a" });
    expect(o.keyof().options).toEqual(["a", "b"]);
    expect(() => o.pick({ zzz: true } as never)).toThrow(/zzz/);
  });
  test("prototype safety", () => {
    const evil = JSON.parse('{"a":1,"__proto__":{"polluted":true}}');
    for (const schema of [
      s.looseObject({ a: s.number() }),
      s.record(s.string(), s.unknown()),
      s.object({ a: s.number() }).catchall(s.unknown()),
    ]) {
      const out = schema.parse(evil) as Record<string, unknown>;
      expect(out.polluted).toBeUndefined();
      expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
      expect(Object.keys(out)).toEqual(["a"]);
    }
    expect(s.strictObject({ a: s.number() }).safeParse(evil).success).toBe(false);
    expect(() => s.object(JSON.parse('{"__proto__":1}'))).toThrow();
  });
});

describe("arrays and tuples", () => {
  test("array", () => {
    const a = s.array(s.number());
    expect(a.parse([1, 2])).toEqual([1, 2]);
    expect(a.safeParse({ length: 0 }).success).toBe(false);
    expect(a.min(1).safeParse([]).success).toBe(false);
    expect(a.max(1).safeParse([1, 2]).success).toBe(false);
    expect(a.length(1).parse([1])).toEqual([1]);
    expect(a.nonempty().safeParse([]).error?.issues[0]).toMatchObject({ code: "too_small", origin: "array" });
    expect(s.string().array().parse(["a"])).toEqual(["a"]);
    expect(a.element.parse(1)).toBe(1);
  });
  test("tuple", () => {
    const t = s.tuple([s.string(), s.number()]);
    expect(t.parse(["a", 1])).toEqual(["a", 1]);
    expect(issues(t, ["a"])).toEqual([["too_small", ""]]);
    expect(issues(t, ["a", 1, 2])).toEqual([["too_big", ""]]);
    expect(issues(t, [1, "a"])).toEqual([
      ["invalid_type", "0"],
      ["invalid_type", "1"],
    ]);
    expect(t.rest(s.boolean()).parse(["a", 1, true, false])).toEqual(["a", 1, true, false]);
    expect(issues(t.rest(s.boolean()), ["a", 1, true, 0])).toEqual([["invalid_type", "3"]]);
    expect(s.tuple([s.string(), s.number().optional()]).parse(["a"])).toEqual(["a"]);
    expect(s.tuple([s.string(), s.number().default(1)]).parse(["a"])).toEqual(["a", 1]);
  });
});

describe("unions and intersections", () => {
  test("union", () => {
    const u = s.union([s.string(), s.number()]);
    expect(u.parse("a")).toBe("a");
    expect(u.parse(1)).toBe(1);
    const issue = u.safeParse(true).error?.issues[0];
    expect(issue).toMatchObject({ code: "invalid_union", path: [] });
    expect(issue?.code === "invalid_union" && issue.errors.map((e) => e[0]?.message)).toEqual([
      "Invalid input: expected string, received boolean",
      "Invalid input: expected number, received boolean",
    ]);
    expect(s.string().or(s.null()).parse(null)).toBe(null);
  });
  test("discriminated union", () => {
    const d = s.discriminatedUnion("type", [
      s.object({ type: s.literal("a"), a: s.string() }),
      s.object({ type: s.enum(["b", "c"]), b: s.number() }),
    ]);
    expect(d.parse({ type: "a", a: "x" })).toEqual({ type: "a", a: "x" });
    expect(d.parse({ type: "c", b: 1 })).toEqual({ type: "c", b: 1 });
    expect(issues(d, { type: "b" })).toEqual([["invalid_type", "b"]]);
    expect(issues(d, { type: "z" })).toEqual([["invalid_union", "type"]]);
    expect(issues(d, null)).toEqual([["invalid_type", ""]]);
    const nested = s.discriminatedUnion("type", [d, s.object({ type: s.literal("n") })]);
    expect(nested.parse({ type: "a", a: "x" })).toEqual({ type: "a", a: "x" });
    expect(() => s.discriminatedUnion("t", [s.object({ t: s.literal(1) }), s.object({ t: s.literal(1) })])).toThrow(
      /Duplicate/,
    );
    expect(() => s.discriminatedUnion("t", [s.object({ t: s.string() })])).toThrow(/t/);
  });
  test("intersection", () => {
    const i = s.object({ a: s.string() }).and(s.object({ b: s.number() }));
    expect(i.parse({ a: "", b: 1, c: 1 })).toEqual({ a: "", b: 1 });
    expect(issues(i, {})).toEqual([
      ["invalid_type", "a"],
      ["invalid_type", "b"],
    ]);
    const conflict = s.intersection(
      s.string(),
      s.string().transform((v) => v.length),
    );
    expect(issues(conflict, "a")).toEqual([["invalid_intersection", ""]]);
    const arrays = s.intersection(s.array(s.looseObject({ a: s.number() })), s.array(s.looseObject({ b: s.number() })));
    expect(arrays.parse([{ a: 1, b: 2 }])).toEqual([{ a: 1, b: 2 }]);
  });
});

describe("records, maps, sets", () => {
  test("record", () => {
    const r = s.record(s.string().min(2), s.number());
    expect(r.parse({ ab: 1 })).toEqual({ ab: 1 });
    expect(issues(r, { a: 1 })).toEqual([["invalid_key", "a"]]);
    expect(issues(r, { ab: "x" })).toEqual([["invalid_type", "ab"]]);
    expect(r.safeParse([]).success).toBe(false);
    expect(r.safeParse(new Map()).success).toBe(false);
    expect(s.record(s.string().toUpperCase(), s.number()).parse({ a: 1 })).toEqual({ A: 1 });
  });
  test("record with a finite key set is exhaustive", () => {
    const e = s.record(s.enum(["a", "b"]), s.number());
    expect(e.parse({ a: 1, b: 2 })).toEqual({ a: 1, b: 2 });
    expect(issues(e, { a: 1 })).toEqual([["invalid_type", "b"]]);
    expect(issues(e, { a: 1, b: 1, c: 1 })).toEqual([["unrecognized_keys", ""]]);
    expect(s.partialRecord(s.enum(["a", "b"]), s.number()).parse({ a: 1 })).toEqual({ a: 1 });
  });
  test("map and set", () => {
    const m = s.map(s.string(), s.number());
    expect(m.parse(new Map([["a", 1]]))).toEqual(new Map([["a", 1]]));
    expect(
      issues(
        m,
        new Map<unknown, unknown>([
          ["a", "x"],
          [1, 1],
        ]),
      ),
    ).toEqual([
      ["invalid_type", "a"],
      ["invalid_key", "1"],
    ]);
    expect(m.safeParse({}).success).toBe(false);
    expect(m.min(1).safeParse(new Map()).success).toBe(false);
    const st = s.set(s.number());
    expect(st.parse(new Set([1]))).toEqual(new Set([1]));
    expect(issues(st, new Set([1, "a"]))).toEqual([["invalid_type", "1"]]);
    expect(st.max(1).safeParse(new Set([1, 2])).success).toBe(false);
  });
});

test("lazy", () => {
  type Tree = { value: number; children: Tree[] };
  const Tree: s.Schema<Tree> = s.object({ value: s.number(), children: s.array(s.lazy(() => Tree)) });
  expect(Tree.parse({ value: 1, children: [{ value: 2, children: [] }] })).toEqual({
    value: 1,
    children: [{ value: 2, children: [] }],
  });
  expect(issues(Tree, { value: 1, children: [{ value: 2, children: [{}] }] })).toEqual([
    ["invalid_type", "children.0.children.0.value"],
    ["invalid_type", "children.0.children.0.children"],
  ]);
});
