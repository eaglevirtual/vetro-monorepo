import { morphoBlueAddress } from "@vetro-protocol/morpho-blue-market";
import { encodeSupplyCollateral } from "@vetro-protocol/morpho-blue-market/actions";
import { type Command } from "commander";
import { type Address } from "viem";

import {
  type MarketSelector,
  parseAmount,
  parseMarket,
  parseOnBehalf,
  parseTokenAmount,
} from "../../../lib/args.ts";
import { type GlobalOptions, createVetroClient } from "../../../lib/client.ts";
import { resolveMarket } from "../../../lib/markets.ts";
import { printTransactionRequest } from "../../../lib/output.ts";

export function register(borrow: Command) {
  borrow
    .command("supply-collateral")
    .description(
      "Print the calldata to add collateral to a position. Morpho Blue pulls the collateral token from the signer",
    )
    .requiredOption(
      "--market <market>",
      "Market, as <collateral>/<loan> (symbols or addresses) or a market id",
      parseMarket,
    )
    .requiredOption(
      "--amount <n>",
      "Amount of the collateral token, in human units",
      parseAmount,
    )
    .requiredOption(
      "--on-behalf <addr>",
      "Position owner that gets the collateral. It can be different from the signer",
      parseOnBehalf,
    )
    .action(async function (
      options: { amount: string; market: MarketSelector; onBehalf: Address },
      command: Command,
    ) {
      const { chainId, client } = await createVetroClient(
        command.optsWithGlobals<GlobalOptions>(),
      );
      const { collateralToken, irm, lltv, loanToken, oracle } =
        await resolveMarket({ client, selector: options.market });
      printTransactionRequest({
        chainId,
        data: encodeSupplyCollateral({
          amount: parseTokenAmount({
            amount: options.amount,
            decimals: collateralToken.decimals,
            token: collateralToken.symbol,
          }),
          marketParams: {
            collateralToken: collateralToken.address,
            irm,
            lltv,
            loanToken: loanToken.address,
            oracle,
          },
          onBehalf: options.onBehalf,
        }),
        to: morphoBlueAddress,
      });
    });
}
