const exceedsLimit = ({
  limit,
  preview,
}: {
  limit: bigint | undefined;
  preview: bigint | undefined;
}) => preview !== undefined && limit !== undefined && preview > limit;

const exceedsMaxDeposit = ({
  amount,
  maxDeposit,
}: {
  amount: bigint;
  maxDeposit: bigint | null | undefined;
}) => maxDeposit !== undefined && maxDeposit !== null && amount > maxDeposit;

export function getInputError({
  amount,
  depositPreview,
  maxDeposit,
  maxMint,
  maxWithdraw,
  nativeBalance,
  redeemPreview,
  tokenBalance,
}: {
  amount: bigint;
  depositPreview?: bigint;
  maxDeposit?: bigint | null;
  maxMint?: bigint;
  maxWithdraw?: bigint;
  nativeBalance: bigint | undefined;
  redeemPreview?: bigint;
  tokenBalance: bigint | undefined;
}) {
  if (amount === 0n) {
    return "enter-amount";
  }
  if (tokenBalance !== undefined && amount > tokenBalance) {
    return "insufficient-balance";
  }
  if (nativeBalance !== undefined && nativeBalance === 0n) {
    return "insufficient-gas";
  }
  if (exceedsLimit({ limit: maxWithdraw, preview: redeemPreview })) {
    return "insufficient-treasury";
  }
  if (exceedsLimit({ limit: maxMint, preview: depositPreview })) {
    return "exceeds-max-mint";
  }
  if (exceedsMaxDeposit({ amount, maxDeposit })) {
    return "exceeds-deposit-cap";
  }
  return undefined;
}
