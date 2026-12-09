import { LocalCurveAggregator } from "../aggregators/curve-local.js";
import type { SuccessfulQuote, SwapOptions, SwapParams } from "../types.js";
import { serveWorker } from "./serve.js";

export type CurveWork = {
  rpcUrl?: string;
  supportedChains?: number[];
} & ({ kind: "warm"; chainId: number } | { kind: "quote"; swap: SwapParams; options: SwapOptions });

class WorkerCurve extends LocalCurveAggregator {
  quote(swap: SwapParams, options: SwapOptions) {
    return this.tryFetchQuote(swap, options);
  }
}

const providers = new Map<string, WorkerCurve>();
serveWorker<CurveWork, SuccessfulQuote | undefined>(async (work) => {
  const { rpcUrl, supportedChains } = work;
  const chainId = work.kind === "warm" ? work.chainId : work.swap.chainId;
  const key = JSON.stringify([chainId, rpcUrl, supportedChains]);
  let provider = providers.get(key);
  if (!provider) {
    provider = new WorkerCurve({ rpcUrlLookup: () => rpcUrl, supportedChains });
    providers.set(key, provider);
  }
  if (work.kind === "warm") {
    await provider.warm(chainId);
    return;
  }
  return provider.quote(work.swap, work.options);
});
