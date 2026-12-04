import { describe, expect, it } from "vitest";

import { createProgram } from "../src/program.ts";

import { runCliRaw } from "./e2e/helpers.ts";

describe("help", function () {
  it.for([
    ["borrow"],
    ["borrow", "allowance"],
    ["borrow", "approve"],
    ["borrow", "market"],
    ["borrow", "markets"],
    ["borrow", "position"],
    ["borrow", "positions"],
    ["borrow", "supply-collateral"],
    ["gateways"],
    ["swap"],
    ["swap", "mint"],
    ["variable-yield"],
    ["variable-yield", "allowance"],
    ["variable-yield", "approve"],
    ["variable-yield", "cancel"],
    ["variable-yield", "claim"],
    ["variable-yield", "claim-all"],
    ["variable-yield", "cooldown"],
    ["variable-yield", "exit-tickets"],
    ["variable-yield", "instant-withdraw"],
    ["variable-yield", "is-instant-withdraw"],
    ["variable-yield", "position"],
    ["variable-yield", "preview-stake"],
    ["variable-yield", "stake"],
    ["variable-yield", "total-assets"],
    ["variable-yield", "unstake"],
  ])("lists --rpc-url in the help of %s", async function (command) {
    const { exitCode, stdout } = await runCliRaw([...command, "--help"]);
    expect(exitCode).toBe(0);
    expect(stdout).toContain("--rpc-url <url>");
  });

  it("marks only the required options as required", async function () {
    const mint = createProgram()
      .commands.find((command) => command.name() === "swap")!
      .commands.find((command) => command.name() === "mint")!;
    const { stdout } = await runCliRaw(["swap", "mint", "--help"]);
    expect(stdout.match(/\(required\)/g)).toHaveLength(
      mint.options.filter((option) => option.mandatory).length,
    );
  });
});
