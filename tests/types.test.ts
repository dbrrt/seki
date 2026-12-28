import { expectTypeOf, test } from "vitest";
import * as s from "../src/index.ts";

// Checked by `tsc --noEmit`.
test("inference", () => {
  const O = s.object({
    a: s.string(),
    b: s.number().optional(),
    c: s.boolean().default(true),
    d: s.string().transform((v) => v.length),
    e: s.unknown(),
    f: s.literal(["x", 1]),
    g: s.enum(["p", "q"]).nullable(),
  });
  expectTypeOf<s.Infer<typeof O>>().toEqualTypeOf<{
    a: string;
    b?: number | undefined;
    c: boolean;
    d: number;
    e: unknown;
    f: "x" | 1;
    g: "p" | "q" | null;
  }>();
  expectTypeOf<s.Input<typeof O>>().toEqualTypeOf<{
    a: string;
    b?: number | undefined;
    c?: boolean | undefined;
    d: string;
    e: unknown;
    f: "x" | 1;
    g: "p" | "q" | null;
  }>();

  const picked = O.pick({ a: true }).extend({ z: s.date() });
  expectTypeOf<s.Infer<typeof picked>>().toEqualTypeOf<{ a: string; z: Date }>();
  const om = O.pick({ a: true, b: true }).partial().required({ b: true });
  expectTypeOf<s.Infer<typeof om>>().toEqualTypeOf<{ a?: string | undefined; b: number }>();

  const t = s.tuple([s.string(), s.number()]).rest(s.boolean());
  expectTypeOf<s.Infer<typeof t>>().toEqualTypeOf<[string, number, ...boolean[]]>();
  const u = s.union([s.string(), s.null()]);
  expectTypeOf<s.Infer<typeof u>>().toEqualTypeOf<string | null>();
  const r = s.record(s.enum(["a", "b"]), s.number());
  expectTypeOf<s.Infer<typeof r>>().toEqualTypeOf<Record<"a" | "b", number>>();
  const p = s.partialRecord(s.enum(["a", "b"]), s.number());
  expectTypeOf<s.Infer<typeof p>>().toEqualTypeOf<Partial<Record<"a" | "b", number>>>();
  const d = s.discriminatedUnion("t", [s.object({ t: s.literal(1), x: s.string() }), s.object({ t: s.literal(2) })]);
  expectTypeOf<s.Infer<typeof d>>().toEqualTypeOf<{ t: 1; x: string } | { t: 2 }>();
  const ro = s.array(s.number()).readonly();
  expectTypeOf<s.Infer<typeof ro>>().toEqualTypeOf<readonly number[]>();
  const c = s.string().transform(Number).pipe(s.number());
  expectTypeOf<s.Input<typeof c>>().toEqualTypeOf<string>();
  expectTypeOf<s.Input<ReturnType<typeof s.coerce.number>>>().toEqualTypeOf<unknown>();

  const Id = s.string().brand<"Id">();
  type Id = s.Infer<typeof Id>;
  expectTypeOf<Id>().toExtend<string>();
  expectTypeOf<string>().not.toExtend<Id>();

  const res = s.string().safeParse("");
  if (res.success) expectTypeOf(res.data).toEqualTypeOf<string>();
  else expectTypeOf(res.error).toEqualTypeOf<s.SekiError>();
});

test("optional union options make the key optional", () => {
  const o = s.object({ a: s.union([s.string().optional(), s.number()]), b: s.union([s.string(), s.number()]) });
  expectTypeOf<s.Infer<typeof o>>().toEqualTypeOf<{ a?: string | number | undefined; b: string | number }>();
});

test("misuse is a type error", () => {
  const o = s.object({ a: s.string() });
  // @ts-expect-error unknown key
  () => o.pick({ nope: true });
  // @ts-expect-error wrong default type
  () => s.string().default(1);
  // @ts-expect-error string schemas have no int()
  () => s.string().int();
  // @ts-expect-error pipe input must accept the output
  () => s.string().pipe(s.number());
});
