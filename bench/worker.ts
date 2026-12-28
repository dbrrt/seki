// Measures one library in its own process, so that libraries do not share JIT feedback.
import * as z from "zod";
import { createUser, SCENARIOS } from "./scenarios.ts";

// Loaded by URL, so that type checking does not depend on a build.
const load = (file: string) => import(new URL(`../dist/${file}`, import.meta.url).href);
const seki = await load("index.js");
const { autoCompile, compile } = await load("jit.js");

const mode = process.argv[2];
if (mode === "seki-auto") autoCompile();
if (mode === "zod-jitless") z.config({ jitless: true });
const lib = mode?.startsWith("zod") ? z : seki;
const finish = mode === "seki-compiled" ? compile : <T>(schema: T) => schema;

let sink: unknown;

/** Median time per call, in nanoseconds. */
function measure(fn: () => unknown): number {
  let batch = 1;
  for (;;) {
    const start = process.hrtime.bigint();
    for (let i = 0; i < batch; i++) sink = fn();
    if (process.hrtime.bigint() - start > 1_000_000n) break;
    batch *= 2;
  }
  const samples: number[] = [];
  for (let s = 0; s < 31; s++) {
    const start = process.hrtime.bigint();
    for (let i = 0; i < batch; i++) sink = fn();
    samples.push(Number(process.hrtime.bigint() - start) / batch);
  }
  return samples.sort((a, b) => a - b)[15] as number;
}

const parsers = Object.entries(SCENARIOS).map(([name, { build, input, valid }]) => {
  const schema = finish(build(lib));
  const value = input();
  if (schema.safeParse(value).success !== valid) throw new Error(`${mode}: wrong result for "${name}"`);
  return { name, run: () => schema.safeParse(value) };
});

// Every schema is warmed up first. Otherwise early scenarios would run on call sites that have only seen one schema.
for (const { run } of parsers) for (let i = 0; i < 2000; i++) sink = run();

// Discarded: V8 may still be optimizing in the background during the first measurements.
for (const { run } of parsers.slice(0, 3)) measure(run);

const results: Record<string, number> = {};
for (const { name, run } of parsers) results[name] = measure(run);
results["create user schema"] = measure(() => finish(createUser(lib)));
if (sink === results) throw new Error("unreachable");
process.stdout.write(JSON.stringify(results));
