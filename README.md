# Seki

Schema validation for TypeScript, in pure TypeScript with no dependencies. The API is close to Zod's.
Seki is not a drop-in replacement: see [Differences from Zod](#differences-from-zod).

> Early development. Not published to npm yet.

```ts
import * as s from "seki";

const User = s.object({
  id: s.int().positive(),
  email: s.email(),
  role: s.enum(["admin", "user"]).default("user"),
  tags: s.array(s.string()).max(10),
});

type User = s.Infer<typeof User>;

User.parse(input); // returns a User, or throws a SekiError

const result = User.safeParse(input);
if (!result.success) console.log(s.prettifyError(result.error));
```

Use `parseAsync` and `safeParseAsync` when a refinement or transform is async. Every schema also
implements [Standard Schema](https://standardschema.dev).

## Compiled schemas

```ts
import { autoCompile, compile } from "seki/jit";

// Either: schemas compile themselves once they are used often. Call this once, at startup.
autoCompile();

// Or: compile one schema now.
const FastUser = compile(User);
```

Both keep behavior and types the same. `autoCompile` compiles a schema after about 100 parses, or sooner when it
parses large arrays or records. It only applies to schemas that you call `parse` or `safeParse` on, and their nested
schemas are compiled with them. Frozen schemas are left alone.

They generate specialized code with `new Function`. Where that is blocked, for example by a strict
Content Security Policy, schemas keep working without it. Compiling costs about as much as creating a Zod
schema, so do it once per schema and not per call. Async parsing, maps, sets and records
with a fixed set of keys run without generated code. Lazy schemas are compiled on first use.

## Performance

Zod 4.6.7, Node.js v24.7.0, Intel(R) Core(TM) Ultra 7 165H. Time per safeParse call, lower is better.

| Scenario                 |     Zod | Zod, no codegen |    Seki | Seki auto | Seki compiled | Seki vs Zod | Auto vs Zod | Compiled vs Zod |
| ------------------------ | ------: | --------------: | ------: | --------: | ------------: | ----------: | ----------: | --------------: |
| string                   |   11 ns |           11 ns |   13 ns |      5 ns |          5 ns |        0.9x |        2.1x |            2.1x |
| string, 3 checks         |  132 ns |          136 ns |   57 ns |     38 ns |         32 ns |        2.3x |        3.5x |            4.1x |
| flat object              |   44 ns |          195 ns |   82 ns |     20 ns |         16 ns |        0.5x |        2.2x |            2.7x |
| strict object            |   73 ns |          225 ns |   95 ns |     30 ns |         25 ns |        0.8x |        2.4x |            2.9x |
| user object              |  418 ns |          1.0 µs |  486 ns |     78 ns |         72 ns |        0.9x |        5.4x |            5.8x |
| 100 users                | 43.0 µs |        102.4 µs | 47.9 µs |    6.1 µs |        6.3 µs |        0.9x |        7.0x |            6.8x |
| 1000 numbers             | 11.8 µs |         11.8 µs |  2.5 µs |    506 ns |        470 ns |        4.8x |       23.4x |           25.2x |
| union, last option       |  105 ns |          176 ns |   65 ns |     19 ns |         16 ns |        1.6x |        5.5x |            6.7x |
| discriminated union      |   53 ns |          158 ns |   80 ns |     19 ns |         15 ns |        0.7x |        2.9x |            3.5x |
| record, 20 keys          |  1.7 µs |          1.7 µs |  607 ns |    439 ns |        446 ns |        2.9x |        4.0x |            3.9x |
| record of 20 users       | 10.7 µs |         22.3 µs | 10.3 µs |    1.7 µs |        1.8 µs |        1.0x |        6.1x |            6.0x |
| recursive tree, 15 nodes |  2.5 µs |          4.5 µs |  1.4 µs |    308 ns |        312 ns |        1.8x |        8.2x |            8.1x |
| tuple                    |  101 ns |           82 ns |   73 ns |     19 ns |         15 ns |        1.4x |        5.4x |            6.6x |
| refine and transform     |   95 ns |          198 ns |  108 ns |     33 ns |         28 ns |        0.9x |        2.8x |            3.3x |
| invalid flat object      |  648 ns |          722 ns |  210 ns |    143 ns |        147 ns |        3.1x |        4.5x |            4.4x |
| invalid user, 1 issue    |  674 ns |          1.4 µs |  599 ns |    198 ns |        188 ns |        1.1x |        3.4x |            3.6x |
| invalid union            |  687 ns |          862 ns |  241 ns |    258 ns |        249 ns |        2.8x |        2.7x |            2.8x |
| create user schema       | 39.5 µs |         50.4 µs |  2.0 µs |    2.0 µs |       33.9 µs |       19.3x |       19.3x |            1.2x |

Run it with `npm run bench`. Each library runs in its own process; the table shows the best of four medians.
On Linux, `taskset -c 0 npm run bench` keeps it on one core, which gives steadier numbers.

Zod generates code for objects by default. Seki only does so through `compile` or `autoCompile`, so uncompiled Seki can be slower
than Zod on objects, where most of the time goes into building the output key by key. Compare the
"Zod, no codegen" column for environments that block code generation.

## Differences from Zod

- `s.Infer` and `s.Input` instead of `z.infer` and `z.input`.
- Formats are top-level only: `s.email()`, not `s.string().email()`. ISO formats are `s.isoDate()`, `s.isoTime()`,
  `s.isoDateTime()` and `s.isoDuration()`.
- There is no `s.any()`. Use `s.unknown()`.
- Custom messages are a string or a function: `s.string("Required")`.
- Methods are not bound. Write `values.map((v) => schema.parse(v))`, not `values.map(schema.parse)`.
- A value of the wrong type gets one issue. Zod can add length issues for the same value.
- A tuple of the wrong length only reports the length.
- A missing key whose output is `undefined` is kept when its type is not optional.
- Intersections that cannot be merged report an `invalid_intersection` issue instead of throwing.
- Deriving from an object that has refinements (`extend`, `pick`, ...) throws. Derive first, then refine.
- `record` keys must be string schemas.
- Not included: JSON Schema export, codecs, template literals, files, functions, locales, registries.

`tests/differential.test.ts` runs the same schemas and inputs through both libraries.

## Development

```sh
npm install
npm run check   # types, lint, tests
npm run bench
```

The [documentation](https://dbrrt.github.io/seki/) is in `docs/` and is built with [OpenMint](https://github.com/dbrrt/openmint).
Pushes to `main` publish it. To preview it on <http://localhost:3000>:

```sh
omint dev docs
```
