import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";

import { ActivityItem } from "../../src/components/base/activityList/activityItem";

const row = {
  badge: "attention",
  page: "swap",
  text: "100 USDC to 99.95 VUSD",
  title: "Swap",
} as const;

describe("ActivityItem", function () {
  it("calls onClick, and not onDismiss, when the user clicks the row", async function () {
    const onClick = vi.fn();
    const onDismiss = vi.fn();
    const screen = await render(
      <ActivityItem {...row} onClick={onClick} onDismiss={onDismiss} />,
    );

    await screen
      .getByRole("button", { name: /100 USDC to 99.95 VUSD/ })
      .click();

    expect(onClick).toHaveBeenCalledOnce();
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("calls onDismiss, and not onClick, when the user clicks Dismiss", async function () {
    const onClick = vi.fn();
    const onDismiss = vi.fn();
    const screen = await render(
      <ActivityItem {...row} onClick={onClick} onDismiss={onDismiss} />,
    );

    await screen.getByRole("button", { name: "Dismiss Swap" }).click();

    expect(onDismiss).toHaveBeenCalledOnce();
    expect(onClick).not.toHaveBeenCalled();
  });

  it.each([
    ["attention", "Action required"],
    ["completed", "Completed"],
    ["failed", "Failed"],
    ["pending", "Pending"],
  ] as const)(
    "names the %s badge to screen readers",
    async function (badge, label) {
      const screen = await render(
        <ActivityItem {...row} badge={badge} onClick={vi.fn()} />,
      );

      await expect
        .element(screen.getByRole("button", { name: new RegExp(label) }))
        .toBeInTheDocument();
    },
  );

  it("shows no Dismiss button without onDismiss", async function () {
    const screen = await render(<ActivityItem {...row} onClick={vi.fn()} />);

    await expect
      .element(screen.getByRole("button", { name: /100 USDC to 99.95 VUSD/ }))
      .toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Dismiss Swap" }).query(),
    ).toBeNull();
  });
});
