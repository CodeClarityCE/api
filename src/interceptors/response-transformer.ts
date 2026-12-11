import {
  type ClassTransformOptions,
  plainToInstance,
  TransformationType,
} from "class-transformer";
import { TransformOperationExecutor } from "class-transformer/cjs/TransformOperationExecutor";

type TransformArgs = Parameters<TransformOperationExecutor["transform"]>;

// The keys class-transformer leaves out of a plain object.
const LEFT_OUT = ["constructor", "__proto__"];

function hasLeftOutKey(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return (
    (prototype === Object.prototype || prototype === null) &&
    LEFT_OUT.some((key) => Object.hasOwn(value, key))
  );
}

class ResponseExecutor extends TransformOperationExecutor {
  override transform(...args: TransformArgs): unknown {
    const value: unknown = args[1];
    if (args[2] || !hasLeftOutKey(value)) return super.transform(...args);
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, this.toPlain(item)]),
    );
  }

  toPlain(value: unknown): unknown {
    const none = undefined as never;
    return this.transform(none, value, none, none, value instanceof Map);
  }
}

/** The class-transformer functions the response serializer uses, keeping every key of a plain object. */
export const responseTransformer = {
  plainToInstance,
  classToPlain: (
    object: unknown,
    options?: ClassTransformOptions,
  ): Record<string, unknown> =>
    new ResponseExecutor(TransformationType.CLASS_TO_PLAIN, {
      exposeUnsetFields: true,
      ...options,
    }).toPlain(object) as Record<string, unknown>,
};
