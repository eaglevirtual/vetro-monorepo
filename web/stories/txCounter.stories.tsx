import type { Meta, StoryObj } from "@storybook/react";
import { fn } from "storybook/test";

import { TxCounter } from "../src/components/flows/txCounter";

const meta: Meta<typeof TxCounter> = {
  args: {
    onClick: fn(),
  },
  component: TxCounter,
  title: "Components/TxCounter",
};

export default meta;

type Story = StoryObj<typeof TxCounter>;

export const Running: Story = {
  args: {
    count: 1,
    needsAttention: false,
  },
};

export const NeedsAttention: Story = {
  args: {
    count: 1,
    needsAttention: true,
  },
};

export const Several: Story = {
  args: {
    count: 3,
    needsAttention: false,
  },
};
