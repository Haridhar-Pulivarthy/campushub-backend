import { activeLockCount, withResourceLock } from "../resourceLock.js";

/** A promise plus the function that resolves it. */
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = (): void => undefined;
  const promise = new Promise<void>((r): void => {
    resolve = r;
  });
  return { promise, resolve };
}

/** Let queued promise callbacks run. */
async function flush(): Promise<void> {
  for (let i = 0; i < 10; i += 1) {
    await Promise.resolve();
  }
}

describe("withResourceLock", (): void => {
  afterEach((): void => {
    expect(activeLockCount()).toBe(0);
  });

  it("runs tasks for the same key one at a time, in arrival order", async (): Promise<void> => {
    const events: string[] = [];
    let running = 0;
    let maxRunning = 0;

    async function task(name: string): Promise<string> {
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      events.push(`start ${name}`);
      await flush();
      events.push(`end ${name}`);
      running -= 1;
      return name;
    }

    const results = await Promise.all(
      ["a", "b", "c", "d"].map((name: string): Promise<string> =>
        withResourceLock("resource-1", (): Promise<string> => task(name)),
      ),
    );

    expect(results).toEqual(["a", "b", "c", "d"]);
    expect(maxRunning).toBe(1);
    expect(events).toEqual([
      "start a",
      "end a",
      "start b",
      "end b",
      "start c",
      "end c",
      "start d",
      "end d",
    ]);
  });

  it("does not make different keys wait for each other", async (): Promise<void> => {
    const holdA = deferred();
    let bRan = false;

    const a = withResourceLock(
      "resource-a",
      (): Promise<void> => holdA.promise,
    );
    const b = withResourceLock("resource-b", async (): Promise<void> => {
      bRan = true;
    });

    await b;
    expect(bRan).toBe(true);
    expect(activeLockCount()).toBe(1); // only resource-a is still held

    holdA.resolve();
    await a;
  });

  it("releases the lock when a task fails, and passes the error through", async (): Promise<void> => {
    const failure = new Error("database unavailable");

    await expect(
      withResourceLock("resource-1", (): Promise<void> =>
        Promise.reject(failure),
      ),
    ).rejects.toBe(failure);
    await expect(
      withResourceLock("resource-1", (): Promise<string> =>
        Promise.resolve("ok"),
      ),
    ).resolves.toBe("ok");
  });

  it("releases for waiting tasks after a failure in the middle of a queue", async (): Promise<void> => {
    const order: string[] = [];
    const first = withResourceLock("resource-1", async (): Promise<void> => {
      order.push("first");
    });
    const second = withResourceLock("resource-1", async (): Promise<void> => {
      order.push("second");
      throw new Error("boom");
    });
    const third = withResourceLock("resource-1", async (): Promise<void> => {
      order.push("third");
    });

    await first;
    await expect(second).rejects.toThrow("boom");
    await third;
    expect(order).toEqual(["first", "second", "third"]);
  });

  it("keeps a waiter queued when the holder releases, then cleans up", async (): Promise<void> => {
    const hold = deferred();
    const holder = withResourceLock(
      "resource-1",
      (): Promise<void> => hold.promise,
    );
    let waiterRan = false;
    const waiter = withResourceLock("resource-1", async (): Promise<void> => {
      waiterRan = true;
    });

    await flush();
    expect(waiterRan).toBe(false);
    expect(activeLockCount()).toBe(1);

    hold.resolve();
    await holder;
    await waiter;
    expect(waiterRan).toBe(true);
  });

  it("lets a task that arrives after cleanup start a fresh lock", async (): Promise<void> => {
    await withResourceLock("resource-1", (): Promise<void> =>
      Promise.resolve(),
    );
    expect(activeLockCount()).toBe(0);

    await expect(
      withResourceLock("resource-1", (): Promise<number> =>
        Promise.resolve(42),
      ),
    ).resolves.toBe(42);
  });
});
