import { type Command } from "commander";

import { register as allowance } from "./commands/allowance.ts";
import { register as approve } from "./commands/approve.ts";
import { register as market } from "./commands/market.ts";
import { register as markets } from "./commands/markets.ts";
import { register as position } from "./commands/position.ts";
import { register as positions } from "./commands/positions.ts";
import { register as supplyCollateral } from "./commands/supplyCollateral.ts";

const borrowCommands = [
  allowance,
  approve,
  market,
  markets,
  position,
  positions,
  supplyCollateral,
];

export function register(program: Command) {
  const borrow = program
    .command("borrow")
    .description("Borrow a pegged token against collateral on Morpho Blue");

  borrowCommands.forEach((registerCommand) => registerCommand(borrow));
}
