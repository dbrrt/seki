import type { Message } from "./core.ts";
import { BigIntSchema, DateSchema, NumberSchema } from "./number.ts";
import { BooleanSchema } from "./primitives.ts";
import { StringSchema } from "./string.ts";

/** Converts the input with the matching built-in (`String`, `Number`, ...) before validating it. */
export const string = (message?: Message): StringSchema<unknown> =>
  new StringSchema<unknown>({ coerce: true, message });
export const number = (message?: Message): NumberSchema<unknown> =>
  new NumberSchema<unknown>({ coerce: true, message });
export const boolean = (message?: Message): BooleanSchema<unknown> =>
  new BooleanSchema<unknown>({ coerce: true, message });
export const bigint = (message?: Message): BigIntSchema<unknown> =>
  new BigIntSchema<unknown>({ coerce: true, message });
export const date = (message?: Message): DateSchema<unknown> => new DateSchema<unknown>({ coerce: true, message });
