import { BoundedThrottlerStorage, MAX_KEYS } from "./bounded-throttler.storage";

describe("BoundedThrottlerStorage", () => {
  let storage: BoundedThrottlerStorage;

  beforeEach(() => {
    storage = new BoundedThrottlerStorage();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("blocks past the limit and says when the oldest hit expires", async () => {
    const now = jest.spyOn(Date, "now").mockReturnValue(0);
    await storage.increment("a", 60_000, 2);
    now.mockReturnValue(10_000);
    expect(await storage.increment("a", 60_000, 2)).toMatchObject({
      isBlocked: false,
    });

    now.mockReturnValue(20_000);
    expect(await storage.increment("a", 60_000, 2)).toMatchObject({
      isBlocked: true,
      timeToBlockExpire: 40,
    });
    now.mockReturnValue(60_000);
    expect(await storage.increment("a", 60_000, 2)).toMatchObject({
      isBlocked: false,
    });
  });

  it("stays bounded under endless keys, forgetting the one used longest ago", async () => {
    await storage.increment("busy", 60_000, 1);
    await storage.increment("idle", 60_000, 1);
    for (let n = 0; n < MAX_KEYS - 2; n++) {
      await storage.increment(`key${n}`, 60_000, 1);
    }
    await storage.increment("busy", 60_000, 1);

    await storage.increment("one more", 60_000, 1);

    expect(storage.size).toBe(MAX_KEYS);
    expect(await storage.increment("busy", 60_000, 1)).toMatchObject({
      isBlocked: true,
    });
    expect(await storage.increment("idle", 60_000, 1)).toMatchObject({
      isBlocked: false,
    });
  });
});
