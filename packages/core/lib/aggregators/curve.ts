import type { SuccessfulQuote, SwapOptions, SwapParams } from "../types.js";
import { WorkerClient } from "../workers/client.js";
import type { CurveWork } from "../workers/curve.js";
import { type CurveConfig, LocalCurveAggregator } from "./curve-local.js";

export type { CurveConfig, CurveQuoteResponse, CurveRouteStep } from "./curve-local.js";

/** Curve uses the SDK's packaged worker on Node and runs locally in browsers. */
export class CurveAggregator extends LocalCurveAggregator {
  private executor?: Promise<WorkerClient<CurveWork, SuccessfulQuote | undefined> | undefined>;

  private getExecutor() {
    if (typeof process === "undefined" || !process.versions?.node) return;
    this.executor ??= import("../workers/node.cjs").then(({ default: runtime }) =>
      runtime.createCurveWorker
        ? new WorkerClient<CurveWork, SuccessfulQuote | undefined>(
            runtime.createCurveWorker,
            this.config.keepWarm ? null : undefined,
          )
        : undefined,
    );
    return this.executor;
  }

  override async warm(chainId: number): Promise<void> {
    const signal = AbortSignal.timeout(30_000);
    const executor = await this.getExecutor();
    if (!executor) return super.warm(chainId);
    await executor.request(
      {
        kind: "warm",
        chainId,
        rpcUrl: this.config.rpcUrlLookup(chainId),
        supportedChains: this.config.supportedChains,
      },
      signal,
    );
  }

  async close(): Promise<void> {
    (await this.executor?.catch(() => undefined))?.close();
  }

  protected override async tryFetchQuote(
    swap: SwapParams,
    options: SwapOptions,
    signal?: AbortSignal,
  ): Promise<SuccessfulQuote> {
    const executor = await this.getExecutor();
    if (!executor) return super.tryFetchQuote(swap, options);
    const result = await executor.request(
      {
        kind: "quote",
        swap,
        options,
        rpcUrl: this.config.rpcUrlLookup(swap.chainId),
        supportedChains: this.config.supportedChains,
      },
      signal,
    );
    if (!result) throw new Error("Curve worker did not return a quote");
    return result;
  }
}

export function curve(config: CurveConfig): CurveAggregator {
  return new CurveAggregator(config);
}
