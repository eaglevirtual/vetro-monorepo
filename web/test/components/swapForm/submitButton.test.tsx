import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";

import { SubmitButton } from "../../../src/components/swapForm/submitButton";

vi.mock("components/requireWalletConnected", () => ({
  RequireWalletConnected: ({ children }: { children: ReactNode }) => children,
}));

const props = {
  actionText: "Swap",
  inputError: undefined,
  isActive: true,
  isAllowanceError: false,
  isLoading: false,
  isPreviewError: false,
};

describe("Swap SubmitButton deposit cap errors", function () {
  it("disables swapping and shows the cap loading error", async function () {
    const screen = await render(<SubmitButton {...props} isMaxDepositError />);

    await expect
      .element(
        screen.getByRole("button", { name: "Error loading deposit cap" }),
      )
      .toBeDisabled();
  });

  it("shows the paused message before the cap loading error", async function () {
    const screen = await render(
      <SubmitButton {...props} isActive={false} isMaxDepositError />,
    );

    await expect
      .element(
        screen.getByRole("button", { name: "Swaps are paused for this token" }),
      )
      .toBeDisabled();
  });

  it("enables swapping when there is no cap loading error", async function () {
    const screen = await render(
      <SubmitButton {...props} isMaxDepositError={false} />,
    );

    await expect
      .element(screen.getByRole("button", { name: "Swap" }))
      .toBeEnabled();
  });
});
