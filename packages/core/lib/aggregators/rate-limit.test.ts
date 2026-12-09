import { describe, expect, it, spyOn } from "bun:test";
import { defaultSwapParams, MockAggregator, quoteSuccess } from "../../test/utils.js";
import { lifi } from "./lifi.js";
import { RateLimitError } from "./rate-limit.js";
import { velora } from "./velora.js";

describe("quote rate limits", () => {
  it.each([
    ["LI.FI", lifi({ apiKey: "fixture-key" }), "x-lifi-api-key", "2600", 2_600_000],
    ["Velora", velora({ apiKey: "fixture-key" }), "x-api-key", undefined, 30_000],
  ] as const)("bounds retries, cooldown, and concurrent probes for %s", async (_name, provider, header, retryAfter, cooldown) => {
    let now = 1_800_000_000_000;
    const clock = spyOn(Date, "now").mockImplementation(() => now);
    const fetcher = spyOn(globalThis, "fetch");
    try {
      fetcher.mockResolvedValueOnce(
        new Response("fixture-key", {
          status: 429,
          headers: retryAfter ? { "Retry-After": retryAfter } : {},
        }),
      );
      const options = { numRetries: 3, deadlineMs: 1_000 };
      const first = await provider.fetchQuote(defaultSwapParams, options);
      expect(first.success).toBe(false);
      if (first.success) throw new Error("Expected rate limit");
      expect(first.error).toBeInstanceOf(RateLimitError);
      expect(JSON.stringify(first.error)).not.toContain("fixture-key");
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(new Headers(fetcher.mock.calls[0]?.[1]?.headers).get(header)).toBe("fixture-key");
      now += cooldown - 1;
      expect((await provider.fetchQuote(defaultSwapParams, options)).success).toBe(false);
      expect(fetcher).toHaveBeenCalledTimes(1);

      now += 1;
      let finish!: (response: Response) => void;
      const pending = new Promise<Response>((resolve) => {
        finish = resolve;
      });
      fetcher.mockImplementationOnce(
        Object.assign(() => pending, { preconnect: fetch.preconnect }),
      );
      const probe = provider.fetchQuote(defaultSwapParams, options);
      expect((await provider.fetchQuote(defaultSwapParams, options)).success).toBe(false);
      expect(fetcher).toHaveBeenCalledTimes(2);
      finish(Response.json({}, { status: 503 }));
      expect((await probe).success).toBe(false);
      expect(fetcher).toHaveBeenCalledTimes(2);
      fetcher.mockResolvedValueOnce(Response.json({}, { status: 429 }));
      expect((await provider.fetchQuote(defaultSwapParams, options)).success).toBe(false);
      expect(fetcher).toHaveBeenCalledTimes(3);
    } finally {
      fetcher.mockRestore();
      clock.mockRestore();
    }
  });

  it("resumes normal requests after a successful probe", async () => {
    let now = 1_800_000_000_000;
    const clock = spyOn(Date, "now").mockImplementation(() => now);
    class RecoveringProvider extends MockAggregator {
      private attempts = 0;

      override async tryFetchQuote() {
        if (++this.attempts === 1) throw new RateLimitError("Limited", now + 1_000);
        return quoteSuccess;
      }
    }
    try {
      const provider = new RecoveringProvider(quoteSuccess);
      expect((await provider.fetchQuote(defaultSwapParams)).success).toBe(false);
      now += 1_000;
      expect((await provider.fetchQuote(defaultSwapParams)).success).toBe(true);
      const quotes = await Promise.all([
        provider.fetchQuote(defaultSwapParams),
        provider.fetchQuote(defaultSwapParams),
      ]);
      expect(quotes.map(({ success }) => success)).toEqual([true, true]);
    } finally {
      clock.mockRestore();
    }
  });

  it("accepts an HTTP date and falls back on malformed or expired values", () => {
    const now = Date.parse("Tue, 08 Dec 2026 12:00:00 GMT");
    const clock = spyOn(Date, "now").mockReturnValue(now);
    try {
      const retryAt = (value: string) =>
        RateLimitError.fromResponse(
          "test",
          new Response(null, { status: 429, headers: { "Retry-After": value } }),
        ).retryAt;
      expect(retryAt("Tue, 08 Dec 2026 12:01:00 GMT")).toBe(now + 60_000);
      expect(retryAt("Tue, 08 Dec 2026 11:59:59 GMT")).toBe(now + 30_000);
      expect(retryAt("nonsense")).toBe(now + 30_000);
    } finally {
      clock.mockRestore();
    }
  });
});
