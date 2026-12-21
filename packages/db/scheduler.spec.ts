import { closePool, resetTables } from "./test/helpers";
import { query } from "./index";
import { runJobOnce } from "./scheduler";

beforeEach(resetTables);
afterAll(closePool);

const row = async (name: string) =>
  (await query<{ runs: number; last_error: string | null; finished: boolean }>(
    "SELECT runs, last_error, last_finished_at IS NOT NULL AS finished FROM scheduled_job_runs WHERE name = $1",
    [name],
  ))[0];

describe("scheduled jobs", () => {
  it("run once per period, however many copies tick", async () => {
    let calls = 0;
    const job = async () => {
      calls += 1;
    };
    expect(await runJobOnce("test.job", job, { minGapSeconds: 60 })).toBe("ran");
    // Another copy ticking a moment later finds it already done for this period.
    expect(await runJobOnce("test.job", job, { minGapSeconds: 60 })).toBe("recent");
    expect(calls).toBe(1);

    // Next period.
    await query("UPDATE scheduled_job_runs SET last_started_at = now() - interval '2 minutes'");
    expect(await runJobOnce("test.job", job, { minGapSeconds: 60 })).toBe("ran");
    expect(calls).toBe(2);
    expect(await row("test.job")).toMatchObject({ runs: 2, finished: true, last_error: null });
  });

  it("never run twice at once, even when a run is slower than its schedule", async () => {
    let running = 0;
    let most = 0;
    const slow = async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 300));
      running -= 1;
    };
    const outcomes = await Promise.all([1, 2, 3].map(() => runJobOnce("test.slow", slow, { minGapSeconds: 0 })));
    expect(most).toBe(1);
    expect(outcomes.filter((outcome) => outcome === "ran")).toHaveLength(1);
    expect(outcomes.every((outcome) => outcome === "ran" || outcome === "busy" || outcome === "recent")).toBe(true);
  });

  it("record a failure without throwing, and clear it on the next success", async () => {
    expect(
      await runJobOnce(
        "test.flaky",
        async () => {
          throw new Error("DNS did not answer");
        },
        { minGapSeconds: 0 },
      ),
    ).toBe("failed");
    expect(await row("test.flaky")).toMatchObject({ last_error: "DNS did not answer", finished: false });
    expect(await runJobOnce("test.flaky", async () => undefined, { minGapSeconds: 0 })).toBe("ran");
    expect(await row("test.flaky")).toMatchObject({ last_error: null, finished: true });
  });
});
