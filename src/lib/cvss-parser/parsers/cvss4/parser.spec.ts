import { CVSS4VectorParser } from "./parser";

describe("CVSS4VectorParser", () => {
  it.each(["valueOf", "hasOwnProperty", "__proto__", "XX"])(
    "skips the unknown metric %s",
    (metric) => {
      const parser = new CVSS4VectorParser();

      expect(parser.parse(`CVSS:4.0/AV:N/${metric}:N/AC:L`)).toEqual(
        parser.parse("CVSS:4.0/AV:N/AC:L"),
      );
    },
  );
});
