import { describe, expect, test } from "vitest";
import * as s from "../src/index.ts";

const codes = (schema: s.Schema, input: unknown) => {
  const r = schema.safeParse(input);
  return r.success ? [] : r.error.issues.map((i) => i.code);
};
const ok = (schema: s.Schema, ...inputs: unknown[]) => {
  for (const i of inputs) expect(schema.safeParse(i), String(i)).toEqual({ success: true, data: i });
};
const bad = (schema: s.Schema, ...inputs: unknown[]) => {
  for (const i of inputs) expect(schema.safeParse(i).success, typeof i === "object" ? "object" : String(i)).toBe(false);
};

describe("primitives", () => {
  test("accept and reject", () => {
    ok(s.string(), "", "a");
    bad(s.string(), 1, null, undefined, {});
    ok(s.number(), 0, -1.5);
    bad(s.number(), "1", Number.NaN, Number.POSITIVE_INFINITY);
    ok(s.boolean(), true, false);
    bad(s.boolean(), 0, "true");
    ok(s.bigint(), 1n);
    bad(s.bigint(), 1);
    ok(s.symbol(), Symbol.iterator);
    bad(s.symbol(), "x");
    ok(s.date(), new Date(0));
    bad(s.date(), new Date(Number.NaN), 0);
    ok(s.null(), null);
    bad(s.null(), undefined);
    ok(s.undefined(), undefined);
    bad(s.undefined(), null);
    ok(s.void(), undefined);
    ok(s.unknown(), 1, null, undefined);
    bad(s.never(), undefined, 1);
    ok(s.nan(), Number.NaN);
    bad(s.nan(), 1);
  });
  test("type issue", () => {
    const r = s.string().safeParse(null);
    expect(r.error?.issues).toEqual([
      { code: "invalid_type", expected: "string", path: [], message: "Invalid input: expected string, received null" },
    ]);
  });
  test("custom messages", () => {
    expect(s.string("Required").safeParse(1).error?.issues[0]?.message).toBe("Required");
    expect(s.string().min(3, "Short").safeParse("a").error?.issues[0]?.message).toBe("Short");
    expect(s.string((i) => i.code).safeParse(1).error?.issues[0]?.message).toBe("invalid_type");
  });
});

describe("literals and enums", () => {
  test("literal", () => {
    ok(s.literal("a"), "a");
    ok(s.literal(["a", 1, null, true, 2n]), "a", 1, null, true, 2n);
    bad(s.literal("a"), "b", undefined);
    expect(codes(s.literal("a"), "b")).toEqual(["invalid_value"]);
  });
  test("enum from array and object", () => {
    const e = s.enum(["a", "b"]);
    ok(e, "a", "b");
    bad(e, "c", 1);
    expect(e.enum.a).toBe("a");
    expect(e.options).toEqual(["a", "b"]);
    ok(e.exclude(["a"]), "b");
    bad(e.extract(["a"]), "b");
    const Native = { Zero: 0, One: 1, 0: "Zero", 1: "One" } as const;
    ok(s.enum(Native), 0, 1);
    bad(s.enum(Native), "Zero", "0");
  });
});

describe("strings", () => {
  test("checks", () => {
    ok(s.string().min(2).max(3), "ab", "abc");
    bad(s.string().min(2).max(3), "a", "abcd");
    ok(s.string().length(2), "ab");
    bad(s.string().length(2), "a", "abc");
    ok(s.string().nonempty(), "a");
    bad(s.string().nonempty(), "");
    ok(s.string().startsWith("a").endsWith("c").includes("b"), "abc");
    bad(s.string().startsWith("a"), "ba");
    bad(s.string().endsWith("a"), "ab");
    bad(s.string().includes("z"), "ab");
    ok(s.string().regex(/^\d+$/), "12");
    bad(s.string().regex(/^\d+$/), "1a");
  });
  test("stateful regexes do not leak state", () => {
    const g = s.string().regex(/a/g);
    ok(g, "a", "a", "a");
  });
  test("reports every failed check", () => {
    expect(codes(s.string().min(5).regex(/^\d+$/), "a")).toEqual(["too_small", "invalid_format"]);
  });
  test("transforms run in order", () => {
    expect(s.string().trim().min(1).toUpperCase().parse(" a ")).toBe("A");
    bad(s.string().trim().min(1), "  ");
    expect(s.string().toLowerCase().parse("AB")).toBe("ab");
    expect(s.string().normalize().parse("e\u0301")).toBe("\u00e9");
  });
  test("schemas are immutable", () => {
    const base = s.string();
    base.min(5);
    ok(base, "a");
  });
});

describe("formats", () => {
  const cases: [string, s.Schema, string[], string[]][] = [
    ["email", s.email(), ["a@b.co", "a.b+c@d-e.org"], ["a", "a@b", ".a@b.co", "a..b@c.de", "a@b.co\n", "a b@c.de"]],
    ["url", s.url(), ["https://a.b/c?d#e", "http://localhost:3000"], ["a.b", "", "//x"]],
    [
      "uuid",
      s.uuid(),
      ["123e4567-e89b-42d3-a456-426614174000", "00000000-0000-0000-0000-000000000000"],
      ["123e4567", "123e4567-e89b-02d3-a456-426614174000"],
    ],
    ["ulid", s.ulid(), ["01ARZ3NDEKTSV4RRFFQ69G5FAV"], ["01ARZ3NDEKTSV4RRFFQ69G5FA", "81ARZ3NDEKTSV4RRFFQ69G5FAV"]],
    ["nanoid", s.nanoid(), ["V1StGXR8_Z5jdHi6B-myT"], ["short"]],
    ["ipv4", s.ipv4(), ["1.2.3.4", "255.255.255.255"], ["256.1.1.1", "1.2.3", "01.2.3.4"]],
    [
      "ipv6",
      s.ipv6(),
      ["::1", "2001:db8::ff00:42:8329", "::", "1:2:3:4:5:6:7:8", "::ffff:1.2.3.4"],
      ["1.2.3.4", ":::", "1:2:3:4:5:6:7", "1::2::3", "12345::", "1:2:3:4:5:6:7:8:9", "[::1]", "::1/64"],
    ],
    ["cidrv4", s.cidrv4(), ["10.0.0.0/8", "1.1.1.1/32"], ["10.0.0.0", "10.0.0.0/33"]],
    ["cidrv6", s.cidrv6(), ["2001:db8::/32", "::/0"], ["::", "::/129"]],
    ["base64", s.base64(), ["", "aGk=", "aGVsbG8h"], ["aGk", "a===", "a-b_"]],
    ["base64url", s.base64url(), ["", "aGk", "a-b_"], ["aGk=", "a+b/", "a"]],
    ["hex", s.hex(), ["", "0aF"], ["0x1", "g"]],
    ["e164", s.e164(), ["+14155552671"], ["14155552671", "+0123"]],
    ["jwt", s.jwt(), ["eyJhbGciOiJIUzI1NiJ9.e30.c2ln"], ["a.b.c", "eyJhbGciOiJIUzI1NiJ9.e30"]],
    ["isoDate", s.isoDate(), ["2024-02-29", "2023-12-31"], ["2023-02-29", "2024-13-01", "2024-04-31", "24-01-01"]],
    ["isoTime", s.isoTime(), ["12:30", "23:59:59", "00:00:00.123"], ["24:00:00", "1:00", "12:60"]],
    [
      "isoDateTime",
      s.isoDateTime(),
      ["2024-01-01T00:00:00Z", "2024-01-01T00:00:00.123Z"],
      ["2024-01-01", "2024-01-01T00:00:00", "2024-01-01T00:00:00+02:00", "2023-02-29T00:00:00Z"],
    ],
    ["isoDuration", s.isoDuration(), ["P1D", "PT1H30M", "P1Y2M3DT4H5M6S", "P2W"], ["P", "PT", "1D", "P1DT"]],
  ];
  test.each(cases)("%s", (name, schema, good, wrong) => {
    ok(schema, ...good);
    bad(schema, ...wrong);
    for (const w of wrong) {
      expect(schema.safeParse(w).error?.issues[0]).toMatchObject({ code: "invalid_format", format: name });
    }
  });
  test("datetime options", () => {
    ok(s.isoDateTime({ offset: true }), "2024-01-01T00:00:00+02:00", "2024-01-01T00:00:00Z");
    ok(s.isoDateTime({ local: true }), "2024-01-01T00:00:00");
  });
  test("chain after a format", () => bad(s.email().max(5), "abc@d.co"));
});

describe("numbers", () => {
  test("checks", () => {
    ok(s.number().min(1).max(3), 1, 3);
    bad(s.number().min(1).max(3), 0, 4);
    bad(s.number().gt(1), 1);
    bad(s.number().lt(1), 1);
    ok(s.number().int(), 3);
    bad(s.number().int(), 1.5, 2 ** 53);
    ok(s.int(), 1);
    ok(s.number().positive(), 1);
    bad(s.number().positive(), 0);
    ok(s.number().nonnegative(), 0);
    bad(s.number().negative(), 0);
    ok(s.number().nonpositive(), 0);
    ok(s.number().multipleOf(0.01), 0.07, 19.99, 0);
    bad(s.number().multipleOf(0.01), 0.075);
    bad(s.number().multipleOf(5), 7);
  });
  test("bigint and date", () => {
    ok(s.bigint().min(1n).max(3n).multipleOf(1n), 2n);
    bad(s.bigint().gt(1n), 1n);
    bad(s.bigint().positive(), 0n);
    bad(s.bigint().multipleOf(2n), 3n);
    ok(s.date().min(new Date(1)).max(new Date(3)), new Date(1));
    bad(s.date().min(new Date(1)), new Date(0));
    expect(s.date().min(new Date(1)).safeParse(new Date(0)).error?.issues[0]).toMatchObject({
      code: "too_small",
      origin: "date",
    });
  });
});

describe("coercion", () => {
  test("converts, then validates", () => {
    expect(s.coerce.string().parse(12)).toBe("12");
    expect(s.coerce.number().min(1).parse("12")).toBe(12);
    bad(s.coerce.number(), "x", undefined);
    expect(s.coerce.boolean().parse("")).toBe(false);
    expect(s.coerce.bigint().parse("5")).toBe(5n);
    bad(s.coerce.bigint(), "x");
    expect(s.coerce.date().parse(0)).toEqual(new Date(0));
    bad(s.coerce.date(), "nope");
    bad(s.coerce.string(), Object.create(null));
    bad(s.coerce.number(), Symbol("x"));
  });
});
