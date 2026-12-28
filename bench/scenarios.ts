// Every scenario is built through the API that Seki and Zod share, so the builder is untyped.
// biome-ignore lint/suspicious/noExplicitAny: see above.
type Lib = any;

export interface Scenario {
  build: (s: Lib) => Lib;
  input: () => unknown;
  valid: boolean;
}

const user = (s: Lib) =>
  s.object({
    id: s.number().int().positive(),
    name: s.string().min(1).max(100),
    email: s.email(),
    active: s.boolean(),
    role: s.enum(["admin", "user", "guest"]),
    tags: s.array(s.string()),
    address: s.object({ street: s.string(), city: s.string(), zip: s.string().length(5) }),
    nickname: s.string().optional(),
  });

const validUser = (i = 1) => ({
  id: i,
  name: `User ${i}`,
  email: `user${i}@example.com`,
  active: i % 2 === 0,
  role: "user",
  tags: ["a", "b", "c"],
  address: { street: "Main 1", city: "Bern", zip: "30001" },
});

const event = (s: Lib) =>
  s.discriminatedUnion("type", [
    s.object({ type: s.literal("click"), x: s.number(), y: s.number() }),
    s.object({ type: s.literal("key"), code: s.string() }),
    s.object({ type: s.literal("scroll"), delta: s.number() }),
  ]);

const tree = (depth: number): unknown => ({
  value: depth,
  children: depth === 0 ? [] : [tree(depth - 1), tree(depth - 1)],
});

export const SCENARIOS: Record<string, Scenario> = {
  string: { build: (s) => s.string(), input: () => "hello", valid: true },
  "string, 3 checks": {
    build: (s) =>
      s
        .string()
        .min(2)
        .max(20)
        .regex(/^[a-z]+$/),
    input: () => "hello",
    valid: true,
  },
  "flat object": {
    build: (s) => s.object({ a: s.string(), b: s.number(), c: s.boolean() }),
    input: () => ({ a: "x", b: 1, c: true }),
    valid: true,
  },
  "strict object": {
    build: (s) => s.strictObject({ a: s.string(), b: s.number(), c: s.boolean() }),
    input: () => ({ a: "x", b: 1, c: true }),
    valid: true,
  },
  "user object": { build: user, input: () => validUser(), valid: true },
  "100 users": {
    build: (s) => s.array(user(s)),
    input: () => Array.from({ length: 100 }, (_, i) => validUser(i + 1)),
    valid: true,
  },
  "1000 numbers": {
    build: (s) => s.array(s.number()),
    input: () => Array.from({ length: 1000 }, (_, i) => i),
    valid: true,
  },
  "union, last option": {
    build: (s) => s.union([s.string(), s.boolean(), s.object({ a: s.number() })]),
    input: () => ({ a: 1 }),
    valid: true,
  },
  "discriminated union": { build: event, input: () => ({ type: "scroll", delta: 3 }), valid: true },
  "record, 20 keys": {
    build: (s) => s.record(s.string(), s.number()),
    input: () => Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`key${i}`, i])),
    valid: true,
  },
  "record of 20 users": {
    build: (s) => s.record(s.string(), user(s)),
    input: () => Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`key${i}`, validUser(i + 1)])),
    valid: true,
  },
  "recursive tree, 15 nodes": {
    build: (s) => {
      const node: Lib = s.object({ value: s.number(), children: s.array(s.lazy(() => node)) });
      return node;
    },
    input: () => tree(3),
    valid: true,
  },
  tuple: { build: (s) => s.tuple([s.string(), s.number(), s.boolean()]), input: () => ["a", 1, true], valid: true },
  "refine and transform": {
    build: (s) =>
      s.object({ a: s.string().transform((v: string) => v.length), b: s.number().refine((n: number) => n > 0) }),
    input: () => ({ a: "abc", b: 1 }),
    valid: true,
  },
  "invalid flat object": {
    build: (s) => s.object({ a: s.string(), b: s.number(), c: s.boolean() }),
    input: () => ({ a: 1, b: "x", c: null }),
    valid: false,
  },
  "invalid user, 1 issue": {
    build: user,
    input: () => ({ ...validUser(), address: { street: "Main 1", city: "Bern", zip: 1 } }),
    valid: false,
  },
  "invalid union": {
    build: (s) => s.union([s.string(), s.number(), s.boolean()]),
    input: () => null,
    valid: false,
  },
};

export const createUser = user;
