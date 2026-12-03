import { TEST_ADDRESS } from "@hemilabs/anvil-fork-setup/utils";
import { morphoBlueAddress } from "@vetro-protocol/morpho-blue-market";
import { type Hex, isAddressEqual, numberToHex, parseUnits } from "viem";
import { getChainId, revert, snapshot } from "viem/actions";
import { allowance, decimals } from "viem-erc20/actions";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import {
  type TransactionRequest,
  createClients,
  decodeApprove,
  fundTestAccount,
  hemiBtc,
  readEnabledMarketTokens,
  runCli,
  runCliRaw,
  sendTransactionRequest,
  usdc,
  vetBtc,
  vusd,
  weth,
} from "./helpers.ts";

describe("borrow approve", function () {
  const rpcUrl = inject("anvilUrl");
  const { publicClient, testClient } = createClients(rpcUrl);

  let enabledMarketTokens: string;
  let snapshotId: Hex;

  const approveOnFork = (extra: string[] = []) => [
    "borrow",
    "approve",
    ...extra,
    "--rpc-url",
    rpcUrl,
  ];

  const readHemiBtcAllowance = () =>
    allowance(publicClient, {
      address: hemiBtc.address,
      owner: TEST_ADDRESS,
      spender: morphoBlueAddress,
    });

  beforeAll(async function () {
    snapshotId = await snapshot(testClient);
    await fundTestAccount({ amount: "1", rpcUrl, token: hemiBtc });
    enabledMarketTokens = await readEnabledMarketTokens(publicClient);
  });

  afterAll(() => revert(testClient, { id: snapshotId }));

  it.for([hemiBtc, weth, vusd])(
    "encodes approve(Morpho Blue, amount) on the market token $symbol",
    async function (token) {
      const request = await runCli<TransactionRequest>(
        approveOnFork(["--token", token.symbol, "--amount", "1.5"]),
      );
      expect(request.chainId).toBe(numberToHex(await getChainId(publicClient)));
      expect(isAddressEqual(request.to, token.address)).toBe(true);
      expect(request.value).toBe("0x0");
      const { amount, spender } = decodeApprove(request);
      expect(isAddressEqual(spender, morphoBlueAddress)).toBe(true);
      expect(amount).toBe(
        parseUnits(
          "1.5",
          await decimals(publicClient, { address: token.address }),
        ),
      );
    },
  );

  it.for([hemiBtc.address.toLowerCase(), "HEMIbtc"])(
    "resolves --token %s to hemiBTC",
    async function (value) {
      const request = await runCli<TransactionRequest>(
        approveOnFork(["--token", value, "--amount", "0.25"]),
      );
      expect(isAddressEqual(request.to, hemiBtc.address)).toBe(true);
    },
  );

  it("sets the allowance when broadcast, and resets it with --amount 0", async function () {
    await sendTransactionRequest({
      request: await runCli<TransactionRequest>(
        approveOnFork(["--token", hemiBtc.symbol, "--amount", "0.5"]),
      ),
      rpcUrl,
    });
    expect(await readHemiBtcAllowance()).toBe(
      parseUnits(
        "0.5",
        await decimals(publicClient, { address: hemiBtc.address }),
      ),
    );

    const receipt = await sendTransactionRequest({
      request: await runCli<TransactionRequest>(
        approveOnFork(["--token", hemiBtc.symbol, "--amount", "0"]),
      ),
      rpcUrl,
    });
    expect(receipt.status).toBe("success");
    expect(await readHemiBtcAllowance()).toBe(0n);
  });

  it.for([usdc.symbol, vetBtc.address])(
    "rejects a token that is not in an enabled market: %s",
    async function (token) {
      const { exitCode, stderr } = await runCliRaw(
        approveOnFork(["--token", token, "--amount", "100"]),
      );
      expect(exitCode).toBe(1);
      expect(JSON.parse(stderr).error).toBe(
        `Not a token of an enabled market: "${token}". Enabled market tokens: ${enabledMarketTokens}`,
      );
    },
  );

  it("rejects an amount with more decimals than the token supports", async function () {
    const { exitCode, stderr } = await runCliRaw(
      approveOnFork(["--token", hemiBtc.symbol, "--amount", "0.000000001"]),
    );
    expect(exitCode).toBe(1);
    expect(JSON.parse(stderr).error).toBe(
      `Amount has more decimals than "${hemiBtc.symbol}" supports: ${await decimals(publicClient, { address: hemiBtc.address })}`,
    );
  });

  it.for(["abc", "-1"])(
    "rejects --amount %s as a usage error",
    async function (amount) {
      const { exitCode, stderr } = await runCliRaw(
        approveOnFork(["--token", hemiBtc.symbol, "--amount", amount]),
      );
      expect(exitCode).toBe(1);
      expect(stderr).toContain("option '--amount");
    },
  );

  it.for([
    [["--amount", "100"], "required option '--token <token>'"],
    [["--token", hemiBtc.symbol], "required option '--amount <n>'"],
  ] as const)(
    "rejects a missing option: %s",
    async function ([extra, message]) {
      const { exitCode, stderr } = await runCliRaw(approveOnFork([...extra]));
      expect(exitCode).toBe(1);
      expect(stderr).toContain(message);
    },
  );
});
