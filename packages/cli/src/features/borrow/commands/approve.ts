import { morphoBlueAddress } from "@vetro-protocol/morpho-blue-market";
import { type Command } from "commander";
import { encodeApproveData } from "viem-erc20/actions";

import { parseNonNegativeAmount, parseTokenAmount } from "../../../lib/args.ts";
import { type GlobalOptions, createVetroClient } from "../../../lib/client.ts";
import { resolveMarketToken } from "../../../lib/markets.ts";
import { printTransactionRequest } from "../../../lib/output.ts";

export function register(borrow: Command) {
  borrow
    .command("approve")
    .description(
      "Print the approval calldata for Morpho Blue to spend a market token",
    )
    .requiredOption(
      "--token <token>",
      "Collateral or loan token of an enabled market, by symbol or address",
    )
    .requiredOption(
      "--amount <n>",
      "Amount in human units, 0 to reset the allowance",
      parseNonNegativeAmount,
    )
    .action(async function (
      options: { amount: string; token: string },
      command: Command,
    ) {
      const { chainId, client } = await createVetroClient(
        command.optsWithGlobals<GlobalOptions>(),
      );
      const token = await resolveMarketToken({ client, value: options.token });
      printTransactionRequest({
        chainId,
        data: encodeApproveData({
          amount: parseTokenAmount({
            amount: options.amount,
            decimals: token.decimals,
            token: options.token,
          }),
          spender: morphoBlueAddress,
        }),
        to: token.address,
      });
    });
}
