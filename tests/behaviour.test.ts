import { describe, expect, test, vi } from "vitest";
import * as s from "../src/index.ts";

const issues = (schema: s.Schema, input: unknown) =>
  schema.safeParse(input).error?.issues.map((i) => [i.code, i.path.join(".")]) ?? [];

describe("wrappers", () => {
  test("optional, nullable, nullish", () => {
    expect(s.string().optional().parse(undefined)).toBeUndefined();
    expect(s.string().optional().safeParse(null).success).toBe(false);
    expect(s.string().nullable().parse(null)).toBeNull();
    expect(s.string().nullish().parse(undefined)).toBeUndefined();
    expect(s.optional(s.string()).unwrap().parse("a")).toBe("a");
  });
  test("default short-circuits, prefault does not", () => {
    const len = s.string().transform((v) => v.length);
    expect(len.default(9).parse(undefined)).toBe(9);
    expect(len.prefault("ab").parse(undefined)).toBe(2);
    expect(s.object({ a: s.number().default(1) }).parse({})).toEqual({ a: 1 });
    expect(s.string().default("x").optional().parse(undefined)).toBe("x");
    let n = 0;
    const counter = s.number().default(() => ++n);
    expect([counter.parse(undefined), counter.parse(undefined)]).toEqual([1, 2]);
  });
  test("defaults are not shared between results", () => {
    const d = s.array(s.number()).default([]);
    d.parse(undefined).push(1);
    expect(d.parse(undefined)).toEqual([]);
  });
  test("catch", () => {
    expect(s.number().catch(0).parse("x")).toBe(0);
    expect(s.object({ a: s.number().catch(0), b: s.string() }).safeParse({ a: "x", b: 1 }).error?.issues).toHaveLength(
      1,
    );
    expect(
      s
        .number()
        .catch((c) => c.issues.length)
        .parse("x"),
    ).toBe(1);
  });
  test("readonly freezes", () => expect(Object.isFrozen(s.array(s.number()).readonly().parse([1]))).toBe(true));
  test("brand is type-only", () => expect(s.string().brand<"Id">().min(1).parse("a")).toBe("a"));
  test("instanceof and custom", () => {
    class A {}
    expect(s.instanceof(A).safeParse({}).success).toBe(false);
    const a = new A();
    expect(s.instanceof(A).parse(a)).toBe(a);
    const px = s.custom<`${number}px`>((v) => typeof v === "string" && /^\d+px$/.test(v), "Not px");
    expect(px.parse("1px")).toBe("1px");
    expect(px.safeParse("1").error?.issues[0]).toMatchObject({ code: "custom", message: "Not px" });
  });
});

describe("refinements", () => {
  test("refine", () => {
    const even = s.number().refine((n) => n % 2 === 0, "Odd");
    expect(even.parse(2)).toBe(2);
    expect(even.safeParse(1).error?.issues).toEqual([{ code: "custom", path: [], message: "Odd" }]);
    expect(even.min(5).safeParse(1).error?.issues).toHaveLength(2);
  });
  test("custom path is relative to the schema", () => {
    const pw = s.object({
      p: s.object({ a: s.string(), b: s.string() }).refine((v) => v.a === v.b, { message: "Mismatch", path: ["b"] }),
    });
    expect(issues(pw, { p: { a: "1", b: "2" } })).toEqual([["custom", "p.b"]]);
  });
  test("skipped when the type is wrong", () => {
    const fn = vi.fn(() => true);
    s.object({ a: s.string() }).refine(fn).safeParse({ a: 1 });
    expect(fn).not.toHaveBeenCalled();
  });
  test("superRefine", () => {
    const uniq = s.array(s.number()).superRefine((v, ctx) => {
      v.forEach((n, i) => {
        if (v.indexOf(n) !== i) ctx.addIssue({ message: "Duplicate", path: [i] });
      });
    });
    expect(issues(s.object({ l: uniq }), { l: [1, 1] })).toEqual([["custom", "l.1"]]);
  });
});

describe("transforms", () => {
  test("transform and pipe", () => {
    const n = s.string().transform(Number).pipe(s.number().min(5));
    expect(n.parse("6")).toBe(6);
    expect(issues(n, "1")).toEqual([["too_small", ""]]);
    const fn = vi.fn();
    s.string().min(5).transform(fn).safeParse("a");
    expect(fn).not.toHaveBeenCalled();
  });
  test("transform can report issues", () => {
    const t = s.string().transform((v, ctx) => {
      const n = Number(v);
      if (Number.isNaN(n)) ctx.addIssue("Not numeric");
      return n;
    });
    expect(t.safeParse("x").error?.issues[0]?.message).toBe("Not numeric");
  });
  test("preprocess", () => expect(s.preprocess((v) => String(v), s.string()).parse(1)).toBe("1"));
  test("errors thrown by callbacks propagate", () => {
    expect(() =>
      s
        .string()
        .transform(() => {
          throw new RangeError("boom");
        })
        .safeParse("a"),
    ).toThrow(RangeError);
  });
  test("re-entrant parsing", () => {
    const inner = s.number();
    const outer = s.object({ a: s.unknown().refine((v) => inner.safeParse(v).success), b: s.string() });
    expect(issues(outer, { a: "x", b: 1 })).toEqual([
      ["custom", "a"],
      ["invalid_type", "b"],
    ]);
  });
});

describe("async", () => {
  const later = <T>(v: T) => new Promise<T>((r) => setTimeout(r, 1, v));
  const even = s.number().refine(async (n) => later(n % 2 === 0), "Odd");
  test("sync parse of async schema throws", () => {
    expect(() => even.safeParse(1)).toThrow(/parseAsync/);
    expect(() =>
      s
        .string()
        .transform(async (v) => v)
        .parse("a"),
    ).toThrow(/parseAsync/);
  });
  test("every container awaits its children", async () => {
    const up = s.string().transform(async (v) => later(v.toUpperCase()));
    const all = s
      .object({
        arr: s.array(up),
        tup: s.tuple([up]).rest(up),
        rec: s.record(s.string(), up),
        map: s.map(up, up),
        set: s.set(up),
        un: s.union([even, up]),
        opt: up.optional(),
        nul: up.nullable(),
        def: up.default("d"),
        cat: even.catch(0),
        lazy: s.lazy(() => up),
        int: s.intersection(s.object({ a: up }), s.object({ b: up })),
        ro: s.array(up).readonly(),
        du: s.discriminatedUnion("t", [s.object({ t: s.literal(1), v: up })]),
      })
      .catchall(up);
    expect(
      await all.parseAsync({
        arr: ["a", "b"],
        tup: ["a", "b"],
        rec: { k: "a" },
        map: new Map([["a", "b"]]),
        set: new Set(["a"]),
        un: "a",
        opt: "a",
        nul: "a",
        cat: 1,
        lazy: "a",
        int: { a: "a", b: "b" },
        ro: ["a"],
        du: { t: 1, v: "a" },
        extra: "a",
      }),
    ).toEqual({
      arr: ["A", "B"],
      tup: ["A", "B"],
      rec: { k: "A" },
      map: new Map([["A", "B"]]),
      set: new Set(["A"]),
      un: "A",
      opt: "A",
      nul: "A",
      def: "d",
      cat: 0,
      lazy: "A",
      int: { a: "A", b: "B" },
      ro: ["A"],
      du: { t: 1, v: "A" },
      extra: "A",
    });
  });
  test("paths and order survive concurrency", async () => {
    const slowFirst = s.number().refine((n) => new Promise<boolean>((r) => setTimeout(r, 10 - n, false)));
    const r = await s.object({ l: s.array(slowFirst), z: s.string() }).safeParseAsync({ l: [1, 5, 9] });
    expect(r.error?.issues.map((i) => i.path.join("."))).toEqual(["l.0", "l.1", "l.2", "z"]);
  });
  test("parseAsync rejects with SekiError", () => expect(even.parseAsync(1)).rejects.toBeInstanceOf(s.SekiError));
});

describe("errors", () => {
  const schema = s.object({ a: s.array(s.number()), b: s.string() });
  test("parse throws a real error", () => {
    try {
      schema.parse({ a: ["x"], b: "" });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(s.SekiError);
      expect(e).toBeInstanceOf(Error);
      expect((e as Error).stack).toContain("behaviour.test");
      expect((e as Error).message).toContain("a[0]");
      expect((e as Error).name).toBe("SekiError");
    }
  });
  test("safeParse error is an Error too", () => {
    const e = schema.safeParse(1).error;
    expect(e).toBeInstanceOf(s.SekiError);
    expect(e).toBeInstanceOf(Error);
    expect(e?.message).toContain("expected object");
  });
  test("formatters", () => {
    const e = schema.safeParse({ a: ["x"], b: 1 }).error as s.SekiError;
    const num = "Invalid input: expected number, received string";
    const str = "Invalid input: expected string, received number";
    expect(s.flattenError(e)).toEqual({ formErrors: [], fieldErrors: { a: [num], b: [str] } });
    expect(s.treeifyError(e)).toEqual({
      errors: [],
      properties: { a: { errors: [], items: [{ errors: [num] }] }, b: { errors: [str] } },
    });
    expect(s.prettifyError(e)).toBe(`✖ ${num}\n  → at a[0]\n✖ ${str}\n  → at b`);
  });
  test("error map applies everywhere except to custom messages", () => {
    const errorMap = (i: s.RawIssue) => (i.code === "invalid_type" ? "TYPE" : undefined);
    const u = s.object({ u: s.union([s.string(), s.number()]), c: s.string("Mine"), n: s.string() });
    const e = u.safeParse({ u: true }, { errorMap }).error?.issues;
    expect(e?.map((i) => i.message)).toEqual(["Invalid input", "Mine", "TYPE"]);
    expect(e?.[0]?.code === "invalid_union" && e[0].errors[0]?.[0]?.message).toBe("TYPE");
  });
  test("standard schema", async () => {
    const std = schema["~standard"];
    expect([std.version, std.vendor]).toEqual([1, "seki"]);
    expect(await std.validate({ a: [], b: "" })).toEqual({ value: { a: [], b: "" } });
    expect(await std.validate({ a: [], b: 1 })).toMatchObject({ issues: [{ path: ["b"] }] });
    expect(
      await s
        .string()
        .refine(async () => true)
        ["~standard"].validate("a"),
    ).toEqual({ value: "a" });
  });
});
