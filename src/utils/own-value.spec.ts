import { ownValue } from "./own-value";

describe("ownValue", () => {
  it.each(["constructor", "toString", "__proto__", "lodash"])(
    "reads %s only when the record holds it",
    (name) => {
      expect(ownValue({}, name)).toBeUndefined();
      expect(ownValue(Object.fromEntries([[name, 1]]), name)).toBe(1);
    },
  );

  it("reads nothing from a missing record", () => {
    expect(ownValue(undefined, "lodash")).toBeUndefined();
    expect(ownValue(null, "lodash")).toBeUndefined();
  });
});
