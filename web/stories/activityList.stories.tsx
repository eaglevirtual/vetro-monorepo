import type { Meta, StoryObj } from "@storybook/react";
import { fn } from "storybook/test";

import { ActivityList } from "../src/components/base/activityList";
import { ActivityItem } from "../src/components/base/activityList/activityItem";

const MOCK_DATE = 1719619200; // Jun 29, 2024

const meta = {
  argTypes: {
    badge: {
      control: "select",
      options: ["attention", "completed", "failed", "pending"],
    },
    date: { control: "number" },
    page: { control: "select", options: ["borrow", "earn", "swap"] },
    text: { control: "text" },
    title: { control: "text" },
  },
  component: ActivityItem,
  title: "Components/ActivityList",
} satisfies Meta<typeof ActivityItem>;

export default meta;
type Story = StoryObj<typeof meta>;

export const ItemPending: Story = {
  args: {
    badge: "pending",
    date: MOCK_DATE,
    page: "earn",
    text: "0.004 USDC staked",
    title: "Earn · Deposit",
  },
};

export const ItemConcluded: Story = {
  args: {
    ...ItemPending.args,
    badge: "completed",
  },
};

export const ItemFailed: Story = {
  args: {
    ...ItemPending.args,
    badge: "failed",
  },
};

export const ItemFlow: Story = {
  args: {
    badge: "pending",
    onClick: fn(),
    onDismiss: fn(),
    page: "swap",
    text: "1,000 USDC to 999.50 VUSD",
    title: "Swap",
  },
};

export const ItemNeedsAttention: Story = {
  args: {
    ...ItemFlow.args,
    badge: "attention",
  },
};

export const ItemBorrow: Story = {
  args: {
    badge: "completed",
    date: MOCK_DATE,
    page: "borrow",
    text: "100 VUSD borrowed",
    title: "Borrow · Open VUSD loan",
  },
};

export const ItemBorrowSupplyPosition: Story = {
  args: {
    badge: "completed",
    date: MOCK_DATE,
    page: "borrow",
    text: "1 BTC supplied",
    title: "Borrow · Supply BTC to VUSD position",
  },
};

export const ItemBorrowMore: Story = {
  args: {
    badge: "completed",
    date: MOCK_DATE,
    page: "borrow",
    text: "1,000 VUSD borrowed",
    title: "Borrow · Borrow more VUSD",
  },
};

export const ItemBorrowRepayPosition: Story = {
  args: {
    badge: "completed",
    date: MOCK_DATE,
    page: "borrow",
    text: "1,000 VUSD repaid",
    title: "Borrow · Repay VUSD position",
  },
};

export const ItemPageOnly: Story = {
  args: {
    badge: "completed",
    date: MOCK_DATE,
    page: "swap",
    text: "500 USDC swapped",
    title: "Swap",
  },
};

export const ItemSwapRedeem: Story = {
  args: {
    badge: "completed",
    date: MOCK_DATE,
    page: "swap",
    text: "500 VUSD redeemed for USDC",
    title: "Swap · Redeem",
  },
};

export const List: Story = {
  // @ts-expect-error render uses ActivityList directly, args are unused
  args: {},
  render: () => (
    <ActivityList
      hasTransactions
      items={[
        {
          badge: "attention",
          id: "flow-deposit",
          onClick: fn(),
          onDismiss: fn(),
          page: "swap",
          text: "1,000 USDC to 999.50 VUSD",
          title: "Swap",
        },
        {
          badge: "pending",
          id: "flow-redeem",
          onClick: fn(),
          onDismiss: fn(),
          page: "swap",
          text: "500 VUSD to 499.80 USDC",
          title: "Swap · Redeem",
        },
        {
          badge: "pending",
          date: MOCK_DATE,
          id: "0x1111111111111111111111111111111111111111111111111111111111111111",
          page: "earn",
          text: "0.004 USDC staked",
          title: "Earn · Deposit",
        },
        {
          badge: "completed",
          date: MOCK_DATE + 1,
          id: "0x2222222222222222222222222222222222222222222222222222222222222222",
          page: "earn",
          text: "10.00 USDC withdrawn",
          title: "Earn · Withdraw",
        },
        {
          badge: "failed",
          date: MOCK_DATE + 2,
          id: "0x3333333333333333333333333333333333333333333333333333333333333333",
          page: "swap",
          text: "500 VUSD redeemed for USDC",
          title: "Swap · Redeem",
        },
        {
          badge: "completed",
          date: MOCK_DATE + 3,
          id: "0x4444444444444444444444444444444444444444444444444444444444444444",
          page: "borrow",
          text: "100 VUSD borrowed",
          title: "Borrow · Open VUSD loan",
        },
      ]}
      onResetFilters={() => undefined}
    />
  ),
};
