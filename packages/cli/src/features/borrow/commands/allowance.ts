import { morphoBlueAddress } from "@vetro-protocol/morpho-blue-market";
import { type Command } from "commander";
import { type Address } from "viem";
import { allowance } from "viem-erc20/actions";

import { parseAddress } from "../../../lib/args.ts";
import { type GlobalOptions, createVetroClient } from "../../../lib/client.ts";
import { resolveMarketToken } from "../../../lib/markets.ts";
import { printResult } from "../../../lib/output.ts";

export function register(borrow: Command) {
  borrow
    .command("allowance")
    .description(
      "Print how much of a market token Morpho Blue is allowed to spend",
    )
    .requiredOption(
      "--token <token>",
      "Collateral or loan token of an enabled market, by symbol or address",
    )
    .requiredOption("--account <addr>", "Token owner", parseAddress)
    .action(async function (
      options: { account: Address; token: string },
      command: Command,
    ) {
      const { client } = await createVetroClient(
        command.optsWithGlobals<GlobalOptions>(),
      );
      const token = await resolveMarketToken({ client, value: options.token });

      const approved = await allowance(client, {
        address: token.address,
        owner: options.account,
        spender: morphoBlueAddress,
      });
      printResult(approved);
    });
}
