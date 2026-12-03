import { TEST_ADDRESS } from "@hemilabs/anvil-fork-setup/utils";
import { morphoBlueAddress } from "@vetro-protocol/morpho-blue-market";
import { type Hex, parseUnits } from "viem";
import { revert, snapshot } from "viem/actions";
import { approve } from "viem-erc20/actions";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import {
  confirmWrite,
  createClients,
  hemiBtc,
  readEnabledMarketTokens,
  runCli,
  runCliRaw,
  usdc,
  vetBtc,
  vusd,
  weth,
} from "./helpers.ts";

describe("borrow allowance", function () {
  const rpcUrl = inject("anvilUrl");
  const { publicClient, testClient, walletClient } = createClients(rpcUrl);
  const approvals = [
    { amount: parseUnits("0.25", hemiBtc.decimals), token: hemiBtc },
    { amount: parseUnits("1.5", weth.decimals), token: weth },
    { amount: parseUnits("250", vusd.decimals), token: vusd },
  ];
  const vusdApproval = approvals[2];

  let enabledMarketTokens: string;
  let snapshotId: Hex;

  const allowanceOnFork = (extra: string[] = []) => [
    "borrow",
    "allowance",
    ...extra,
    "--rpc-url",
    rpcUrl,
  ];

  beforeAll(async function () {
    snapshotId = await snapshot(testClient);
    for (const { amount, token } of approvals) {
      const hash = await approve(walletClient, {
        address: token.address,
        amount,
        spender: morphoBlueAddress,
      });
      await confirmWrite({ client: publicClient, hash });
    }
    enabledMarketTokens = await readEnabledMarketTokens(publicClient);
  });

  afterAll(() => revert(testClient, { id: snapshotId }));

  it.for(approvals)(
    "reads the allowance granted to Morpho Blue on $token.symbol",
    async function ({ amount, token }) {
      const approved = await runCli(
        allowanceOnFork(["--token", token.symbol, "--account", TEST_ADDRESS]),
      );
      expect(approved).toBe(amount.toString());
    },
  );

  it.for([vusd.address, "vUsD"])(
    "reads the VUSD allowance by --token %s",
    async function (token) {
      const approved = await runCli(
        allowanceOnFork(["--token", token, "--account", TEST_ADDRESS]),
      );
      expect(approved).toBe(vusdApproval.amount.toString());
    },
  );

  it("reads 0 for an account that approved nothing", async function () {
    const approved = await runCli(
      allowanceOnFork([
        "--token",
        hemiBtc.symbol,
        "--account",
        "0x000000000000000000000000000000000000dEaD",
      ]),
    );

    expect(approved).toBe("0");
  });

  it.for([usdc.symbol, vetBtc.address])(
    "rejects a token that is not in an enabled market: %s",
    async function (token) {
      const { exitCode, stderr } = await runCliRaw(
        allowanceOnFork(["--token", token, "--account", TEST_ADDRESS]),
      );
      expect(exitCode).toBe(1);
      expect(JSON.parse(stderr).error).toBe(
        `Not a token of an enabled market: "${token}". Enabled market tokens: ${enabledMarketTokens}`,
      );
    },
  );

  it("rejects an invalid --account", async function () {
    const { exitCode, stderr } = await runCliRaw(
      allowanceOnFork(["--token", vusd.symbol, "--account", "notanaddress"]),
    );
    expect(exitCode).toBe(1);
    expect(stderr).toContain('Invalid address: "notanaddress"');
  });

  it.for([
    [["--account", TEST_ADDRESS], "required option '--token <token>'"],
    [["--token", vusd.symbol], "required option '--account <addr>'"],
  ] as const)(
    "rejects a missing option: %s",
    async function ([extra, message]) {
      const { exitCode, stderr } = await runCliRaw(allowanceOnFork([...extra]));
      expect(exitCode).toBe(1);
      expect(stderr).toContain(message);
    },
  );
});
