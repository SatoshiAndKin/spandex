import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { encodeFunctionData, erc20Abi } from "viem";
import {
  defaultSwapParams,
  nativeInputSwap,
  nativeOutputSwap,
  recordOutput,
  testConfig,
  usdcBalanceSwap,
} from "../../test/utils.js";
import { getQuotes } from "../getQuotes.js";
import { relay } from "./relay.js";

describe("Relay", () => {
  const requestId = "0x1234";
  const statusPath = `/intents/status?requestId=${requestId}`;
  const depositData = encodeFunctionData({
    abi: erc20Abi,
    functionName: "transfer",
    args: ["0x0000000000000000000000000000000000000001", 1n],
  });
  let server: Bun.Server<undefined>;

  beforeAll(() => {
    server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        if (request.method !== "POST" || new URL(request.url).pathname !== "/quote") {
          return new Response(null, { status: 404 });
        }
        const { originChainId, destinationChainId, amount } = (await request.json()) as {
          originChainId: number;
          destinationChainId: number;
          amount: string;
        };
        const crossChain = originChainId !== destinationChainId;
        return Response.json({
          steps: [
            {
              id: crossChain ? "deposit" : "swap",
              items: [
                {
                  data: { to: defaultSwapParams.inputToken, data: depositData, value: "0" },
                  check: crossChain ? { endpoint: statusPath, method: "GET" } : undefined,
                },
              ],
            },
          ],
          details: { currencyIn: { amount }, currencyOut: { amount: "900000" } },
          fees: { gas: { amount: "1000", currency: { address: defaultSwapParams.outputToken } } },
        });
      },
    });
  });

  afterAll(() => server.stop(true));

  function fixtureRelay() {
    return relay({ url: server.url.origin });
  }

  it("generates a quote", async () => {
    const quote = await fixtureRelay().fetchQuote(defaultSwapParams);
    if (!quote.success || quote.provider !== "relay") {
      throw new Error("Failed to parse the Relay quote", {
        cause: quote.success === false ? quote.error : undefined,
      });
    }

    expect(quote.outputAmount).toBe(900_000n);
    expect(quote.networkFee).toBe(1_000n);
    expect(quote.txData).toEqual({
      to: defaultSwapParams.inputToken,
      data: depositData,
      value: 0n,
    });
  });

  it("passes the api key header when configured", async () => {
    const originalFetch = globalThis.fetch;
    let requestHeaders: Headers | undefined;
    globalThis.fetch = Object.assign(
      async (_input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
        requestHeaders = new Headers(init?.headers);
        return new Response(
          JSON.stringify({
            steps: [
              {
                id: "swap",
                items: [
                  {
                    data: {
                      to: "0x0000000000000000000000000000000000000001",
                      data: "0x",
                      value: "0",
                    },
                  },
                ],
              },
            ],
            details: {
              currencyIn: { amount: defaultSwapParams.inputAmount.toString() },
              currencyOut: { amount: "900000" },
            },
          }),
        );
      },
      { preconnect: originalFetch.preconnect },
    );

    try {
      await relay({ apiKey: "relay-test-key" }).fetchQuote(defaultSwapParams);
    } finally {
      globalThis.fetch = originalFetch;
    }

    expect(requestHeaders?.get("x-api-key")).toBe("relay-test-key");
    expect(requestHeaders?.get("Content-Type")).toBe("application/json");
  });

  it("supports native in", async () => {
    const quote = await recordOutput("relay/native-input", async () => {
      return relay().fetchQuote(nativeInputSwap);
    }).then((r) => r.result);
    if (!quote?.success || quote.provider !== "relay") {
      throw new Error("Failed to fetch quote");
    }
    expect(quote.outputAmount).toBeGreaterThan(0n);
  }, 30_000);

  it("supports native out", async () => {
    const quote = await recordOutput("relay/native-output", async () => {
      return relay().fetchQuote(nativeOutputSwap);
    }).then((r) => r.result);
    if (!quote?.success || quote.provider !== "relay") {
      throw new Error("Failed to fetch quote");
    }
    expect(quote.outputAmount).toBeGreaterThan(0n);
  }, 30_000);

  it("supports cross-chain quotes", async () => {
    const quote = await fixtureRelay().fetchQuote({
      ...defaultSwapParams,
      outputChainId: 10,
    });

    if (!quote.success || quote.provider !== "relay") {
      throw new Error("Failed to fetch quote");
    }

    expect(quote.execution).toBe("async");
    expect(quote.inputChainId).toBe(8453);
    expect(quote.outputChainId).toBe(10);
    expect(quote.check?.endpoint).toBe(new URL(statusPath, server.url).href);
    expect(quote.check?.method).toBe("GET");
    expect(quote.check?.type).toBe("endpoint");
  });

  it("partially simulates cross-chain quotes", async () => {
    const config = testConfig([fixtureRelay()]);
    const quote = (
      await getQuotes({
        config,
        swap: {
          ...usdcBalanceSwap,
          // Aave’s Base USDC reserve holds transferable USDC for the live simulation.
          swapperAccount: "0x4e65fe4dba92790696d040ac24aa414708f5c0ab",
          outputChainId: 10,
        },
      })
    )[0];

    if (!quote?.success || quote?.provider !== "relay") {
      throw new Error("Failed to fetch the Relay quote for simulation", {
        cause: quote?.success === false ? quote.error : undefined,
      });
    }

    expect(quote.execution).toBe("async");
    expect(quote.simulation).toBeDefined();
    expect(quote.simulation?.success).toBe(true);
    if (quote.simulation?.success) {
      expect(quote.simulation.outputAmount).toBe(quote.outputAmount);
      expect(quote.simulation.gasUsed).toBeGreaterThan(0n);
    }
  }, 30_000);
});
