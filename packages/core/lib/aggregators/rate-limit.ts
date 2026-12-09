import { QuoteError } from "../types.js";

const DEFAULT_COOLDOWN_MS = 30_000;

export class RateLimitError extends QuoteError {
  constructor(
    message: string,
    readonly retryAt: number,
  ) {
    super(message);
  }

  static fromResponse(provider: string, response: Response): RateLimitError {
    void response.body?.cancel().catch(() => undefined);
    const now = Date.now();
    const retryAfter = response.headers.get("retry-after")?.trim() ?? "";
    const parsed = /^\d+$/.test(retryAfter)
      ? now + Number(retryAfter) * 1000
      : /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), /i.test(retryAfter)
        ? Date.parse(retryAfter)
        : Number.NaN;
    const retryAt =
      Number.isSafeInteger(parsed) && parsed >= now ? parsed : now + DEFAULT_COOLDOWN_MS;
    return new RateLimitError(`${provider} API rate limited (HTTP 429)`, retryAt);
  }
}
