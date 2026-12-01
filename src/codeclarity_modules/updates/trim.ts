import { Transform } from "class-transformer";

const trimmed = (value: unknown): unknown =>
  typeof value === "string" ? value.trim() : value;

/** Trims a string field, or each string of an array field; other values pass unchanged. */
export const Trim = (): PropertyDecorator =>
  Transform(({ value }: { value: unknown }) =>
    Array.isArray(value) ? value.map(trimmed) : trimmed(value),
  );
