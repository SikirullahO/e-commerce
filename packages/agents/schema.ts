/**
 * Tiny typed schemas for tool inputs. Each schema gives both the JSON Schema
 * shown to the model and a strict parser the backend runs on whatever the
 * model sends: the model's arguments are never trusted as they are.
 */

export class SchemaError extends Error {}

/** The type a schema parses to. */
export type Infer<S> = S extends Schema<infer T> ? T : never;

export interface Schema<T> {
  readonly json: Record<string, unknown>;
  readonly optional: boolean;
  parse(value: unknown, path: string): T;
}

const fail = (path: string, message: string): never => {
  throw new SchemaError(`${path} ${message}`);
};

export const s = {
  string: (options: { min?: number; max: number; description?: string; pattern?: RegExp }): Schema<string> => ({
    json: {
      type: "string",
      maxLength: options.max,
      ...(options.min ? { minLength: options.min } : {}),
      ...(options.description ? { description: options.description } : {}),
    },
    optional: false,
    parse(value, path) {
      if (typeof value !== "string") return fail(path, "must be text");
      const text = value.trim();
      if (text.length < (options.min ?? 0) || text.length > options.max) {
        return fail(path, `must be ${options.min ?? 0} to ${options.max} characters`);
      }
      if (options.pattern && !options.pattern.test(text)) return fail(path, "has an invalid format");
      return text;
    },
  }),

  uuid: (description?: string): Schema<string> => ({
    json: { type: "string", format: "uuid", ...(description ? { description } : {}) },
    optional: false,
    parse(value, path) {
      if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
        return fail(path, "must be an id taken from a tool result (look it up first)");
      }
      return value;
    },
  }),

  integer: (options: { min: number; max: number; description?: string }): Schema<number> => ({
    json: { type: "integer", minimum: options.min, maximum: options.max, ...(options.description ? { description: options.description } : {}) },
    optional: false,
    parse(value, path) {
      if (!Number.isInteger(value) || (value as number) < options.min || (value as number) > options.max) {
        return fail(path, `must be a whole number from ${options.min} to ${options.max}`);
      }
      return value as number;
    },
  }),

  number: (options: { min: number; max: number; description?: string }): Schema<number> => ({
    json: { type: "number", minimum: options.min, maximum: options.max, ...(options.description ? { description: options.description } : {}) },
    optional: false,
    parse(value, path) {
      if (typeof value !== "number" || !Number.isFinite(value) || value < options.min || value > options.max) {
        return fail(path, `must be a number from ${options.min} to ${options.max}`);
      }
      return value;
    },
  }),

  enumOf: <const V extends string>(values: readonly V[], description?: string): Schema<V> => ({
    json: { type: "string", enum: values, ...(description ? { description } : {}) },
    optional: false,
    parse(value, path) {
      if (typeof value !== "string" || !(values as readonly string[]).includes(value)) {
        return fail(path, `must be one of: ${values.join(", ")}`);
      }
      return value as V;
    },
  }),

  optional: <T>(schema: Schema<T>): Schema<T | undefined> => ({
    json: schema.json,
    optional: true,
    parse(value, path) {
      return value === undefined || value === null ? undefined : schema.parse(value, path);
    },
  }),

  /** An object with exactly these properties (anything else is refused). */
  object: <Shape extends Record<string, Schema<unknown>>>(
    shape: Shape,
  ): Schema<{ [K in keyof Shape]: Shape[K] extends Schema<infer T> ? T : never }> => ({
    json: {
      type: "object",
      properties: Object.fromEntries(Object.entries(shape).map(([key, schema]) => [key, schema.json])),
      required: Object.entries(shape).filter(([, schema]) => !schema.optional).map(([key]) => key),
      additionalProperties: false,
    },
    optional: false,
    parse(value, path) {
      if (typeof value !== "object" || value === null || Array.isArray(value)) return fail(path, "must be an object");
      const input = value as Record<string, unknown>;
      for (const key of Object.keys(input)) {
        if (!Object.prototype.hasOwnProperty.call(shape, key)) fail(`${path}.${key}`, "is not allowed");
      }
      const out: Record<string, unknown> = {};
      for (const [key, schema] of Object.entries(shape)) {
        const parsed = schema.parse(input[key], `${path}.${key}`);
        if (parsed !== undefined) out[key] = parsed;
      }
      return out as { [K in keyof Shape]: Shape[K] extends Schema<infer T> ? T : never };
    },
  }),
};
