import { afterEach, expect, test, vi } from "vitest";
import * as s from "../src/index.ts";
import { autoCompile } from "../src/jit.ts";

afterEach(() => {
  autoCompile(false);
  vi.unstubAllGlobals();
});

/** Counts how often code is generated. */
function spyOnFunction() {
  const spy = vi.fn();
  const counting = new Proxy(Function, {
    construct(target, args) {
      if (args.length > 1) spy();
      return Reflect.construct(target, args);
    },
  });
  vi.stubGlobal("Function", counting);
  return spy;
}
const repeat = <T>(n: number, fn: () => T): T[] => Array.from({ length: n }, fn);

test("compiles a schema once, and only after repeated use", () => {
  const spy = spyOnFunction();
  autoCompile();
  const schema = s.object({ a: s.string(), b: s.number().optional() });
  repeat(50, () => schema.safeParse({ a: "x" }));
  expect(spy).toHaveBeenCalledTimes(0);
  const results = repeat(200, () => schema.safeParse({ a: "x", c: 1 }));
  expect(spy).toHaveBeenCalledTimes(1);
  for (const r of results) expect(r).toEqual({ success: true, data: { a: "x" } });
  expect(schema.safeParse({ a: 1 }).error?.issues).toMatchObject([{ code: "invalid_type", path: ["a"] }]);
  expect(() => schema.parse({ a: 1 })).toThrow(s.SekiError);
});

test("is off by default and can be turned off", () => {
  const spy = spyOnFunction();
  const schema = s.object({ a: s.string() });
  repeat(300, () => schema.safeParse({ a: "x" }));
  autoCompile();
  autoCompile(false);
  repeat(300, () => schema.safeParse({ a: "x" }));
  expect(spy).not.toHaveBeenCalled();
});

test("schemas derived from a compiled one do not reuse its code", () => {
  autoCompile();
  const base = s.string();
  repeat(300, () => base.safeParse("a"));
  expect(base.min(3).safeParse("a").success).toBe(false);
});

test("keeps working where code generation is blocked", () => {
  vi.stubGlobal("Function", () => {
    throw new EvalError("blocked by CSP");
  });
  autoCompile();
  const schema = s.object({ a: s.string() });
  for (const r of repeat(300, () => schema.safeParse({ a: "x" }))) expect(r.success).toBe(true);
});

test("sparse arrays and arrays that change while they are read stay validated", () => {
  const sparse = new Array(3);
  sparse[1] = "a";
  for (const schema of [s.array(s.string()), s.array(s.string().min(1))]) {
    expect(schema.safeParse(sparse).error?.issues.map((i) => i.path[0])).toEqual([0, 2]);
  }
  let reads = 0;
  const tricky = new Proxy(["a"], { get: (t, k) => (k === "0" ? (reads++ === 0 ? "a" : 1) : Reflect.get(t, k)) });
  expect(s.array(s.string()).parse(tricky)).toEqual(["a"]);
});

test("large inputs count as more use than small ones", () => {
  const spy = spyOnFunction();
  autoCompile();
  const list = s.array(s.object({ a: s.number() }));
  const big = repeat(500, () => ({ a: 1 }));
  repeat(2, () => list.parse(big));
  expect(spy).toHaveBeenCalledTimes(1);
  const record = s.record(s.string(), s.number());
  repeat(2, () => record.parse(Object.fromEntries(big.map((_, i) => [`k${i}`, i]))));
  expect(spy).toHaveBeenCalledTimes(2);
});

test("frozen schemas keep working", () => {
  autoCompile();
  const schema = Object.freeze(s.object({ a: s.string() }));
  for (const r of repeat(300, () => schema.safeParse({ a: "x" }))) expect(r.success).toBe(true);
});

test("generated entry points behave like the methods they replace", async () => {
  autoCompile();
  for (const schema of [
    s.string("Mine"),
    s.object({ a: s.string("Mine") }).transform((v) => v.a),
    s.number().default(1),
  ]) {
    const inputs = ["x", { a: "x" }, { a: 1 }, 1, undefined, null];
    const errorMap = () => "mapped";
    const observe = () =>
      inputs.map((v) => {
        let thrown: unknown;
        try {
          schema.parse(v, { errorMap });
        } catch (e) {
          thrown = e instanceof s.SekiError && e.stack ? e.issues : e;
        }
        const r = schema.safeParse(v);
        return [r.success, r.data, r.error?.message, schema.safeParse(v, { errorMap }).error?.issues, thrown];
      });
    const before = observe();
    repeat(300, () => schema.safeParse("x"));
    expect(observe()).toEqual(before);
    expect(await schema["~standard"].validate(null)).toHaveProperty("issues");
    expect(Object.keys(schema)).not.toContain("safeParse");
  }
});

test("waits for schemas that are not initialized yet", () => {
  autoCompile();
  const schema = s.object({ a: s.string(), b: s.lazy(() => Later).optional() });
  const input = { a: "x", b: null };
  expect(repeat(300, () => schema.or(s.null()).safeParse(null).success)).not.toContain(false);
  const loop = s.array(s.union([s.string(), s.lazy(() => Later)]));
  expect(repeat(300, () => loop.safeParse(["x"]).success)).not.toContain(false);
  const Later = s.null();
  expect(repeat(300, () => schema.safeParse(input).success)).not.toContain(false);
  expect(loop.parse(["x", null])).toEqual(["x", null]);
});
