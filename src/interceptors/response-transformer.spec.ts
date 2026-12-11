import { Expose, instanceToPlain } from "class-transformer";

import { responseTransformer } from "./response-transformer";

class Shown {
  @Expose() id = 1;
  hidden = "secret";
  @Expose() deps: unknown = {};
}

const options = { excludeExtraneousValues: true };
const serialized = (value: unknown): string =>
  JSON.stringify(responseTransformer.classToPlain(value, options));

describe("responseTransformer", () => {
  it.each(["constructor", "toString", "__proto__", "lodash"])(
    "keeps a key named %s at every level",
    (name) => {
      const named = (value: unknown): object =>
        Object.fromEntries([
          ["first", 1],
          [name, value],
        ]);
      const value = { list: [named(named("1.0.0"))], ...named([2]) };

      expect(serialized(value)).toBe(JSON.stringify(value));
    },
  );

  it("still leaves unexposed fields out inside such an object", () => {
    const shown = new Shown();
    shown.deps = Object.fromEntries([["constructor", new Shown()]]);

    expect(serialized([shown])).toBe(
      '[{"id":1,"deps":{"constructor":{"id":1,"deps":{}}}}]',
    );
  });

  it("gives the same answer as class-transformer for other values", () => {
    const value = {
      shown: new Shown(),
      date: new Date(0),
      none: null,
      unset: undefined,
      map: new Map([["a", 1]]),
      set: new Set([1]),
      nested: { list: [{ a: "b" }], empty: {} },
    };

    expect(responseTransformer.classToPlain(value, options)).toStrictEqual(
      instanceToPlain(value, options),
    );
  });
});
