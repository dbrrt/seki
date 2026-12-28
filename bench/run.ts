import { execFileSync } from "node:child_process";
import { cpus } from "node:os";
import { fileURLToPath } from "node:url";
import zod from "zod/package.json" with { type: "json" };

const MODES = ["zod", "zod-jitless", "seki", "seki-auto", "seki-compiled"] as const;
const ROUNDS = 4;
const worker = fileURLToPath(new URL("./worker.ts", import.meta.url));

// Every other round runs in reverse order, because the CPU slows down as it heats up. The best round counts.
const best = new Map<string, Record<string, number>>();
for (let round = 0; round < ROUNDS; round++) {
  for (const mode of round % 2 === 0 ? MODES : [...MODES].reverse()) {
    const result: Record<string, number> = JSON.parse(
      execFileSync(process.execPath, [worker, mode], { encoding: "utf8" }),
    );
    const previous = best.get(mode);
    if (previous) for (const name in result) result[name] = Math.min(result[name] as number, previous[name] as number);
    best.set(mode, result);
  }
}

const ns = (mode: string, name: string) => best.get(mode)?.[name] as number;
const show = (value: number) => (value >= 1000 ? `${(value / 1000).toFixed(1)} µs` : `${value.toFixed(0)} ns`);

console.log(
  `Zod ${zod.version}, Node.js ${process.version}, ${cpus()[0]?.model}. Time per safeParse call, lower is better.\n`,
);
console.log(
  "| Scenario | Zod | Zod, no codegen | Seki | Seki auto | Seki compiled | Seki vs Zod | Auto vs Zod | Compiled vs Zod |",
);
console.log("|---|--:|--:|--:|--:|--:|--:|--:|--:|");
for (const name of Object.keys(best.get("zod") ?? {})) {
  const zod = ns("zod", name);
  const cells = MODES.map((mode) => show(ns(mode, name)));
  const ratios = ["seki", "seki-auto", "seki-compiled"].map((mode) => `${(zod / ns(mode, name)).toFixed(1)}x`);
  console.log(`| ${[name, ...cells, ...ratios].join(" | ")} |`);
}
