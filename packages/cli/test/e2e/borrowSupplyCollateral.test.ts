import { TEST_ADDRESS } from "@hemilabs/anvil-fork-setup/utils";
import { blueAbi } from "@morpho-org/blue-sdk-viem";
import {
  marketIds,
  morphoBlueAddress,
} from "@vetro-protocol/morpho-blue-market";
import {
  type Address,
  type Hash,
  decodeFunctionData,
  isAddressEqual,
  keccak256,
  numberToHex,
  parseEventLogs,
  parseUnits,
  zeroAddress,
} from "viem";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";
import { getChainId, readContract } from "viem/actions";
import { balanceOf, decimals } from "viem-erc20/actions";
import { beforeAll, describe, expect, inject, it } from "vitest";

import {
  type TransactionRequest,
  createClients,
  fundTestAccount,
  hemiBtc,
  readMarketParams,
  runCli,
  runCliRaw,
  sendTransactionRequest,
  vusd,
  withSnapshot,
} from "./helpers.ts";

describe("borrow supply-collateral", function () {
  const rpcUrl = inject("anvilUrl");
  const { publicClient } = createClients(rpcUrl);
  const account = privateKeyToAddress(generatePrivateKey());

  const supplyOnFork = (extra: string[] = []) => [
    "borrow",
    "supply-collateral",
    ...extra,
    "--rpc-url",
    rpcUrl,
  ];

  const hemiBtcPair = `${hemiBtc.symbol}/${vusd.symbol}`;
  let hemiBtcMarket: Hash;

  beforeAll(async function () {
    const params = await Promise.all(
      marketIds.map((marketId) =>
        readMarketParams({ client: publicClient, marketId }),
      ),
    );
    hemiBtcMarket =
      marketIds[
        params.findIndex(({ collateralToken }) =>
          isAddressEqual(collateralToken, hemiBtc.address),
        )
      ];
  });

  const readCollateral = async function (user: Address) {
    const [, , collateral] = await readContract(publicClient, {
      abi: blueAbi,
      address: morphoBlueAddress,
      args: [hemiBtcMarket, user],
      functionName: "position",
    });
    return collateral;
  };

  it.for(marketIds)(
    "encodes supplyCollateral(marketParams, amount, onBehalf, 0x) for market %s",
    async function (marketId) {
      const request = await runCli<TransactionRequest>(
        supplyOnFork([
          "--market",
          marketId,
          "--amount",
          "0.25",
          "--on-behalf",
          account,
        ]),
      );
      const marketParams = await readMarketParams({
        client: publicClient,
        marketId,
      });

      expect(request.chainId).toBe(numberToHex(await getChainId(publicClient)));
      expect(isAddressEqual(request.to, morphoBlueAddress)).toBe(true);
      expect(request.value).toBe("0x0");
      const decoded = decodeFunctionData({
        abi: blueAbi,
        data: request.data,
      });
      if (decoded.functionName !== "supplyCollateral") {
        throw new Error(`Unexpected function: ${decoded.functionName}`);
      }
      const [decodedParams, assets, onBehalf, data] = decoded.args;
      const { collateralToken, irm, lltv, loanToken, oracle } = decodedParams;
      expect(isAddressEqual(loanToken, marketParams.loanToken)).toBe(true);
      expect(
        isAddressEqual(collateralToken, marketParams.collateralToken),
      ).toBe(true);
      expect(isAddressEqual(oracle, marketParams.oracle)).toBe(true);
      expect(isAddressEqual(irm, marketParams.irm)).toBe(true);
      expect(lltv).toBe(marketParams.lltv);
      expect(assets).toBe(
        parseUnits(
          "0.25",
          await decimals(publicClient, {
            address: marketParams.collateralToken,
          }),
        ),
      );
      expect(isAddressEqual(onBehalf, account)).toBe(true);
      expect(data).toBe("0x");
    },
  );

  it("adds the collateral to the on-behalf position once the calldata is broadcast", async function () {
    const readBalance = () =>
      balanceOf(publicClient, {
        account: TEST_ADDRESS,
        address: hemiBtc.address,
      });

    await withSnapshot({
      rpcUrl,
      async run() {
        await fundTestAccount({ amount: "1", rpcUrl, token: hemiBtc });
        const approveReceipt = await sendTransactionRequest({
          request: await runCli<TransactionRequest>([
            "borrow",
            "approve",
            "--token",
            hemiBtc.symbol,
            "--amount",
            "0.4",
            "--rpc-url",
            rpcUrl,
          ]),
          rpcUrl,
        });
        expect(approveReceipt.status).toBe("success");
        const [collateralBefore, balanceBefore] = await Promise.all([
          readCollateral(account),
          readBalance(),
        ]);

        const receipt = await sendTransactionRequest({
          request: await runCli<TransactionRequest>(
            supplyOnFork([
              "--market",
              hemiBtcPair,
              "--amount",
              "0.4",
              "--on-behalf",
              account,
            ]),
          ),
          rpcUrl,
        });

        const assets = parseUnits("0.4", hemiBtc.decimals);
        expect(receipt.status).toBe("success");
        const [event] = parseEventLogs({
          abi: blueAbi,
          eventName: "SupplyCollateral",
          logs: receipt.logs,
        });
        expect(event.args.assets).toBe(assets);
        expect(isAddressEqual(event.args.caller, TEST_ADDRESS)).toBe(true);
        expect(event.args.id).toBe(hemiBtcMarket);
        expect(isAddressEqual(event.args.onBehalf, account)).toBe(true);
        expect(await readCollateral(account)).toBe(collateralBefore + assets);
        expect(await readBalance()).toBe(balanceBefore - assets);
      },
    });
  });

  it("rejects an amount with more decimals than the collateral token supports", async function () {
    const { exitCode, stderr } = await runCliRaw(
      supplyOnFork([
        "--market",
        hemiBtcPair,
        "--amount",
        "0.000000001",
        "--on-behalf",
        account,
      ]),
    );
    expect(exitCode).toBe(1);
    expect(JSON.parse(stderr).error).toBe(
      `Amount has more decimals than "${hemiBtc.symbol}" supports: ${await decimals(publicClient, { address: hemiBtc.address })}`,
    );
  });

  it("rejects a market id that is not enabled", async function () {
    const value = keccak256("0x00");
    const { exitCode, stderr } = await runCliRaw(
      supplyOnFork([
        "--market",
        value,
        "--amount",
        "1",
        "--on-behalf",
        account,
      ]),
    );
    expect(exitCode).toBe(1);
    expect(JSON.parse(stderr).error).toContain(
      `Not an enabled market: "${value}". Enabled markets: `,
    );
  });

  it.for([
    ["notanaddress", 'Invalid address: "notanaddress"'],
    [
      zeroAddress,
      `On-behalf address cannot be the zero address: "${zeroAddress}"`,
    ],
  ])("rejects --on-behalf %s", async function ([value, message]) {
    const { exitCode, stderr } = await runCliRaw(
      supplyOnFork([
        "--market",
        hemiBtcPair,
        "--amount",
        "1",
        "--on-behalf",
        value,
      ]),
    );
    expect(exitCode).toBe(1);
    expect(stderr).toContain(message);
  });

  it.for(["0", "abc", "-1"])(
    "rejects --amount %s as a usage error",
    async function (amount) {
      const { exitCode, stderr } = await runCliRaw(
        supplyOnFork([
          "--market",
          hemiBtcPair,
          "--amount",
          amount,
          "--on-behalf",
          account,
        ]),
      );
      expect(exitCode).toBe(1);
      expect(stderr).toContain("option '--amount");
    },
  );

  it.for([
    [["--amount", "1", "--on-behalf", account], "required option '--market"],
    [
      ["--market", hemiBtcPair, "--on-behalf", account],
      "required option '--amount",
    ],
    [
      ["--market", hemiBtcPair, "--amount", "1"],
      "required option '--on-behalf",
    ],
  ] as const)(
    "rejects a missing option: %s",
    async function ([extra, message]) {
      const { exitCode, stderr } = await runCliRaw(supplyOnFork([...extra]));
      expect(exitCode).toBe(1);
      expect(stderr).toContain(message);
    },
  );
});
