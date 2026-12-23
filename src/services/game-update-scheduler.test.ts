import assert from "node:assert/strict";
import { test } from "node:test";
import { GameUpdateScheduler } from "./game-update-scheduler.js";

test("starts immediately, ignores duplicate starts, and waits for active work on stop", async () => {
  let calls = 0;
  let releaseTask: (() => void) | undefined;

  const scheduler = new GameUpdateScheduler(
    async () => {
      calls += 1;
      await new Promise<void>((resolve) => {
        releaseTask = resolve;
      });
    },
    {
      intervalMs: 15 * 60 * 1_000,
      onError: (error) => {
        throw error;
      },
    },
  );

  scheduler.start();
  await Promise.resolve();
  scheduler.start();

  assert.equal(calls, 1);

  const stopping = scheduler.stop();
  releaseTask?.();
  await stopping;

  assert.equal(calls, 1);
});

test("rejects polling intervals shorter than ten minutes", () => {
  assert.throws(
    () =>
      new GameUpdateScheduler(async () => {}, {
        intervalMs: 60_000,
        onError: () => {},
      }),
    /at least 600000 milliseconds/,
  );
});
