import { afterEach, describe, expect, it, vi } from "vitest";
import { checkCronSecret } from "./auth";
import { runScheduledCrons } from "./scheduled";

describe("checkCronSecret", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const requestWith = (secret?: string) =>
    new Request("https://example.com/api/automations/cron", {
      headers: secret ? { "x-cron-secret": secret } : {},
    });

  it("is not-configured when the env secret is absent", () => {
    vi.stubEnv("AUTOMATION_CRON_SECRET", "");
    expect(checkCronSecret(requestWith("anything"))).toBe("not-configured");
  });

  it("accepts the exact secret and rejects others", () => {
    vi.stubEnv("AUTOMATION_CRON_SECRET", "s3cr3t-value");
    expect(checkCronSecret(requestWith("s3cr3t-value"))).toBe("ok");
    expect(checkCronSecret(requestWith("s3cr3t-valuf"))).toBe("unauthorized");
    expect(checkCronSecret(requestWith("short"))).toBe("unauthorized");
    expect(checkCronSecret(requestWith())).toBe("unauthorized");
  });
});

describe("runScheduledCrons", () => {
  it("calls all cron endpoints through the self binding with the secret header", async () => {
    const seen: Array<{ url: string; secret: string | null }> = [];
    const env = {
      AUTOMATION_CRON_SECRET: "s3cr3t-value",
      WORKER_SELF_REFERENCE: {
        fetch: async (request: Request) => {
          seen.push({
            url: request.url,
            secret: request.headers.get("x-cron-secret"),
          });
          return new Response("{}", { status: 200 });
        },
      },
    };

    const results = await runScheduledCrons(env);

    expect(results).toEqual([
      { path: "/api/automations/cron", ok: true, status: 200 },
      { path: "/api/flows/cron", ok: true, status: 200 },
      { path: "/api/broadcasts/cron", ok: true, status: 200 },
    ]);
    expect(seen.map((s) => new URL(s.url).pathname)).toEqual([
      "/api/automations/cron",
      "/api/flows/cron",
      "/api/broadcasts/cron",
    ]);
    expect(seen.every((s) => s.secret === "s3cr3t-value")).toBe(true);
  });

  it("skips (without calling) when the secret is not configured", async () => {
    const fetchSpy = vi.fn(async () => new Response("{}", { status: 200 }));
    const results = await runScheduledCrons({
      WORKER_SELF_REFERENCE: { fetch: fetchSpy },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(results.every((r) => !r.ok && r.status === null)).toBe(true);
  });

  it("reports per-endpoint failures instead of throwing", async () => {
    const env = {
      AUTOMATION_CRON_SECRET: "s3cr3t-value",
      WORKER_SELF_REFERENCE: {
        fetch: async (request: Request) => {
          if (request.url.includes("flows")) throw new Error("boom");
          return new Response("{}", { status: 500 });
        },
      },
    };
    const results = await runScheduledCrons(env);
    expect(results[0]).toMatchObject({ ok: false, status: 500 });
    expect(results[1]).toMatchObject({ ok: false, status: null, error: "boom" });
  });
});
