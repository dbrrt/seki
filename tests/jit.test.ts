import { afterEach, expect, expectTypeOf, test, vi } from "vitest";
import * as s from "../src/index.ts";
import { compile } from "../src/jit.ts";

afterEach(() => vi.unstubAllGlobals());

test("falls back when code generation is blocked", () => {
  vi.stubGlobal("Function", () => {
    throw new EvalError("blocked by CSP");
  });
  const schema = s.object({ a: s.string() });
  expect(compile(schema)).toBe(schema);
});

test("keeps types", () => {
  const schema = compile(s.object({ a: s.string().transform(Number) }));
  expectTypeOf<s.Infer<typeof schema>>().toEqualTypeOf<{ a: number }>();
  expectTypeOf<s.Input<typeof schema>>().toEqualTypeOf<{ a: string }>();
});

test("keys and values from the schema cannot inject code", () => {
  // biome-ignore lint/suspicious/noTemplateCurlyInString: part of the injection attempt.
  const key = '"];globalThis.pwned=1;//\u2028`${1}\\';
  const schema = compile(s.object({ [key]: s.literal(key) }));
  expect(schema.parse({ [key]: key })).toEqual({ [key]: key });
  expect("pwned" in globalThis).toBe(false);
});

test("callbacks run once per parse, also on failure", () => {
  const fn = vi.fn(() => false);
  compile(s.union([s.object({ a: s.string().refine(fn) }), s.number()])).safeParse({ a: "x" });
  expect(fn).toHaveBeenCalledTimes(1);
});

test("async, checks added later, and use as a child", async () => {
  const schema = compile(s.object({ a: s.string().transform(async (v) => v.length) }));
  expect(await schema.parseAsync({ a: "abc" })).toEqual({ a: 3 });
  const list = compile(s.array(s.number()));
  expect(list.refine((v) => v.length > 1).safeParse([1]).success).toBe(false);
  expect(s.object({ l: list, o: compile(s.string().optional()) }).parse({ l: [1] })).toEqual({ l: [1] });
  expect(compile(s.object({ l: list })).safeParse({ l: ["x"] }).error?.issues[0]?.path).toEqual(["l", 0]);
});

test("error map reaches compiled schemas", () => {
  const r = compile(s.object({ a: s.string() })).safeParse({}, { errorMap: () => "mapped" });
  expect(r.error?.issues[0]?.message).toBe("mapped");
});

test("recursive schemas can be compiled in their own declaration", () => {
  type Node = { value: number; next?: Node | undefined; children: Node[] };
  const Node: s.Schema<Node> = compile(
    s.object({ value: s.number(), next: s.lazy(() => Node).optional(), children: s.array(s.lazy(() => Node)) }),
  );
  const input = { value: 1, next: { value: 2, children: [] }, children: [{ value: 3, children: [] }] };
  expect(Node.parse(input)).toEqual(input);
  const bad = Node.safeParse({ value: 1, next: { value: "x", children: [{}] }, children: [] });
  expect(bad.error?.issues.map((i) => i.path.join("."))).toEqual([
    "next.value",
    "next.children.0.value",
    "next.children.0.children",
  ]);
  type Link = { link: Link | null };
  const Link: s.Schema<Link> = compile(s.object({ link: s.lazy(() => Link.nullable()) }));
  expect(Link.parse({ link: { link: null } })).toEqual({ link: { link: null } });
});

test("lazy schemas fall back if code generation is only blocked later", () => {
  const schema = compile(s.array(s.lazy(() => s.object({ a: s.string() }))));
  vi.stubGlobal("Function", () => {
    throw new EvalError("blocked by CSP");
  });
  expect(schema.parse([{ a: "x" }])).toEqual([{ a: "x" }]);
});
