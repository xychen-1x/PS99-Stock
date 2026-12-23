export interface GameUpdateSchedulerOptions {
  intervalMs: number;
  onError: (error: unknown) => void;
}

const MIN_INTERVAL_MS = 10 * 60 * 1_000;

export class GameUpdateScheduler {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private activeRun: Promise<void> | undefined;
  private started = false;
  private stopped = false;

  constructor(
    private readonly task: () => Promise<void>,
    private readonly options: GameUpdateSchedulerOptions,
  ) {
    if (
      !Number.isSafeInteger(options.intervalMs) ||
      options.intervalMs < MIN_INTERVAL_MS
    ) {
      throw new RangeError(
        `intervalMs must be at least ${MIN_INTERVAL_MS} milliseconds.`,
      );
    }
  }

  start(): void {
    if (this.started || this.stopped) {
      return;
    }

    this.started = true;
    void this.runOnce();
  }

  async stop(): Promise<void> {
    this.stopped = true;

    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }

    await this.activeRun;
  }

  private async runOnce(): Promise<void> {
    if (this.stopped) {
      return;
    }

    const currentRun = (async () => {
      try {
        await this.task();
      } catch (error) {
        try {
          this.options.onError(error);
        } catch {
          // A logging callback must not break scheduler cleanup.
        }
      }
    })();

    this.activeRun = currentRun;
    await currentRun;
    this.activeRun = undefined;

    if (!this.stopped) {
      this.timer = setTimeout(() => {
        this.timer = undefined;
        void this.runOnce();
      }, this.options.intervalMs);
    }
  }
}
