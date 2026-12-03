import cron from "node-cron";
import { getPool } from "./index";

/**
 * Scheduled jobs that run once per period however many copies of a service
 * are deployed.
 *
 * Every copy schedules the job, and at each tick tries to run it:
 *  - a database lock (one connection held while it runs) means only one
 *    copy runs it at a time, so a slow run never overlaps the next;
 *  - claiming the job's row in scheduled_job_runs, only if it last started
 *    at least `minGapSeconds` ago, means it starts once per period even when
 *    the copies' clocks tick a moment apart.
 * The row also keeps the last finish and error, for health checks.
 */

export interface JobOptions {
  /** Least time between two starts; about half the schedule's period. */
  minGapSeconds: number;
  /** Time zone for the cron expression (default: the server's). */
  timezone?: string;
}

export type JobOutcome = "ran" | "busy" | "recent" | "failed";

const lockKey = (name: string) => `scheduled-job:${name}`;

/** Runs the job now if no other copy is running it and it is due; never throws. */
export const runJobOnce = async (name: string, job: () => Promise<unknown>, options: JobOptions): Promise<JobOutcome> => {
  let client;
  // A connection that failed mid-run is discarded, not reused.
  let broken: Error | undefined;
  try {
    client = await getPool().connect();
  } catch (error) {
    console.error(
      JSON.stringify({ level: "error", event: "scheduled_job_unavailable", job: name, error: error instanceof Error ? error.message : String(error) }),
    );
    return "failed";
  }
  try {
    const locked = await client.query<{ ok: boolean }>("SELECT pg_try_advisory_lock(hashtext($1)) AS ok", [lockKey(name)]);
    if (!locked.rows[0].ok) return "busy";
    try {
      const claimed = await client.query(
        `INSERT INTO scheduled_job_runs (name, last_started_at) VALUES ($1, now())
         ON CONFLICT (name) DO UPDATE SET last_started_at = now(), runs = scheduled_job_runs.runs + 1
         WHERE scheduled_job_runs.last_started_at <= now() - make_interval(secs => $2)
         RETURNING name`,
        [name, options.minGapSeconds],
      );
      if (claimed.rowCount === 0) return "recent";
      try {
        await job();
        await client.query("UPDATE scheduled_job_runs SET last_finished_at = now(), last_error = NULL WHERE name = $1", [name]);
        return "ran";
      } catch (error) {
        const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
        console.error(JSON.stringify({ level: "error", event: "scheduled_job_failed", job: name, error: message, time: new Date().toISOString() }));
        await client.query("UPDATE scheduled_job_runs SET last_error = $2 WHERE name = $1", [name, message]);
        return "failed";
      }
    } finally {
      await client.query("SELECT pg_advisory_unlock(hashtext($1))", [lockKey(name)]);
    }
  } catch (error) {
    broken = error instanceof Error ? error : new Error(String(error));
    // The database itself is unreachable: try again at the next tick.
    console.error(
      JSON.stringify({ level: "error", event: "scheduled_job_unavailable", job: name, error: error instanceof Error ? error.message : String(error) }),
    );
    return "failed";
  } finally {
    client.release(broken);
  }
};

/** Schedules a job (see the module comment); `name` identifies it across copies. */
export const scheduleJob = (name: string, expression: string, job: () => Promise<unknown>, options: JobOptions) =>
  cron.schedule(expression, () => void runJobOnce(name, job, options), options.timezone ? { timezone: options.timezone } : undefined);
