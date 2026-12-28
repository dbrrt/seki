<!--
Sync Impact Report (temporary: remove before committing)
- Version change: template → 1.0.0 (initial ratification)
- Principles: I. Pure TypeScript, II. Performance Is a Feature, III. Types Are the Contract,
  IV. Test-First, V. Small and Simple
- Added sections: Technical Constraints, Development Workflow
- Removed sections: none
- Stated by the maintainer: Zod alternative, pure TypeScript, better performance (I, II).
  Drafted as defaults for review: III, IV, V and the details of every section.
- Deferred, to settle in the first spec:
  - TODO(ZOD_COMPATIBILITY): drop-in Zod API, or Zod-like with its own API
  - TODO(RUNTIME_CODEGEN): whether `new Function`/`eval` compilation is allowed
-->

# Seki Constitution

Seki is a schema validation library for TypeScript: an alternative to Zod, written in pure
TypeScript, with better performance.

## Core Principles

### I. Pure TypeScript

- All library source MUST be TypeScript. Native addons, WebAssembly and compiler plugins
  MUST NOT be required to use Seki.
- The published package MUST have zero runtime dependencies.
- Core code MUST NOT rely on APIs specific to one runtime, such as Node.js built-ins.

Rationale: Seki installs and runs anywhere TypeScript output runs, with no build step imposed
on its users.

### II. Performance Is a Feature

- Every performance claim MUST be backed by a reproducible benchmark in this repository that
  compares Seki with a pinned, current stable version of Zod.
- Seki MUST be faster than that Zod version on each benchmarked parsing scenario. An
  exception MUST be documented with its cause.
- Benchmarks MUST cover valid and invalid input, and schema creation as well as parsing.
- A change to a parsing hot path MUST include before and after benchmark results.

Rationale: performance is the reason to choose Seki over Zod, so it is measured, not assumed.

### III. Types Are the Contract

- The static type inferred from a schema MUST match what the schema returns at runtime.
- Public types MUST NOT expose `any`. Untrusted input MUST be typed as `unknown`.
- Inference behavior MUST be covered by type-level tests.
- Type-checking cost MUST be considered when public types change.

Rationale: a validator whose types disagree with its runtime behavior is worse than none.

### IV. Test-First

- Tests MUST be written before the implementation and MUST fail before it exists.
- Each schema type MUST have tests for accepted input, rejected input and reported errors.
- A bug fix MUST start with a test that reproduces the bug.
- An optimization MUST NOT change observable behavior unless a spec calls for it.

Rationale: aggressive optimization is only safe on top of tests that pin behavior.

### V. Small and Simple

- The public API MUST stay minimal. Each addition MUST trace to a requirement in a spec.
- Modules MUST be tree-shakeable and free of import-time side effects.
- Code that trades clarity for speed MUST be justified by a benchmark.

Rationale: bundle size and maintainability matter to users as much as raw throughput.

## Technical Constraints

- TypeScript MUST be compiled in `strict` mode.
- Parsing MUST be safe on untrusted input, including keys such as `__proto__`.
- Intentional differences from Zod behavior MUST be documented.
- Development dependencies are allowed, but MUST NOT leak into the published package.

## Development Workflow

- Features follow the Spec Kit flow: specify, plan, tasks, implement. Specs live in `specs/`.
- Each plan MUST pass a check against this constitution before implementation starts.
- Type checking, linting and tests MUST pass before a change is merged.

## Governance

- This constitution takes precedence over other project practices.
- Amendments are made by changing this file, with the reason given in the commit or pull request.
- Versions follow semantic versioning. MAJOR: a principle is removed or redefined
  incompatibly. MINOR: a principle or section is added or materially expanded. PATCH: wording
  or clarification only.
- Reviews MUST verify compliance. A violation MUST be justified in the plan's complexity
  tracking, or the change MUST be simplified.

**Version**: 1.0.0 | **Ratified**: 2026-12-28 | **Last Amended**: 2026-12-28
