import type { Message } from "./core.ts";
import {
  ArraySchema,
  IntersectionSchema,
  type NullableSchema,
  type OptionalSchema,
  PipeSchema,
  Schema,
  TransformSchema,
  UnionSchema,
} from "./schema.ts";

export * as coerce from "./coerce.ts";
export {
  type DiscriminatedUnionSchema,
  discriminatedUnion,
  type LazySchema,
  lazy,
  type MapSchema,
  map,
  partialRecord,
  type RecordSchema,
  record,
  type SetSchema,
  set,
  type TupleSchema,
  tuple,
} from "./collections.ts";
export {
  type ErrorMap,
  type Issue,
  type Message,
  type ParseParams,
  type RawIssue,
  type SafeParseResult,
  SekiError,
} from "./core.ts";
export { type ErrorTree, type FlatError, flattenError, prettifyError, treeifyError } from "./errors.ts";
export * from "./formats.ts";
export { type BigIntSchema, bigint, type DateSchema, date, int, type NumberSchema, number } from "./number.ts";
export { looseObject, type ObjectSchema, object, type Shape, strictObject } from "./object.ts";
export {
  type BooleanSchema,
  boolean,
  type EnumSchema,
  enum,
  instanceof,
  type LiteralSchema,
  literal,
  nan,
  never,
  null,
  type SimpleSchema,
  symbol,
  type UnknownSchema,
  undefined,
  unknown,
  void,
} from "./primitives.ts";
export {
  type ArraySchema,
  AsyncParseError,
  type Brand,
  type CatchSchema,
  type DefaultSchema,
  type Infer,
  type Input,
  type IntersectionSchema,
  type NullableSchema,
  type OptionalSchema,
  type PipeSchema,
  type PrefaultSchema,
  type ReadonlySchema,
  type RefineContext,
  Schema,
  type TransformSchema,
  type UnionSchema,
} from "./schema.ts";
export { type StringSchema, string } from "./string.ts";

export const array = <S extends Schema>(element: S, message?: Message): ArraySchema<S> =>
  new ArraySchema({ element, message });
export const union = <const T extends readonly Schema[]>(options: T, message?: Message): UnionSchema<T> =>
  new UnionSchema({ options, message });
export const intersection = <A extends Schema, B extends Schema>(left: A, right: B): IntersectionSchema<A, B> =>
  new IntersectionSchema({ left, right });
export const optional = <S extends Schema>(schema: S): OptionalSchema<S> => schema.optional();
export const nullable = <S extends Schema>(schema: S): NullableSchema<S> => schema.nullable();

/** Runs `fn` on the raw input, then validates its result with `schema`. */
export const preprocess = <S extends Schema>(
  fn: (value: unknown) => unknown,
  schema: S,
): PipeSchema<TransformSchema<unknown, unknown>, S> =>
  new PipeSchema({ in: new TransformSchema<unknown, unknown>({ fn }), out: schema });

class CustomSchema<T> extends Schema<T, T> {
  type(value: unknown): unknown {
    return value;
  }
}

/** Accepts the values for which `test` returns a truthy value. */
export const custom = <T>(test: (value: unknown) => unknown, message?: Message): Schema<T, T> =>
  new CustomSchema<T>({}).refine(test, message);
