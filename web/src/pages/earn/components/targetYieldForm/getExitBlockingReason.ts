export function getExitBlockingReason({
  canRequestRedeem,
  claimableShares,
  maxRequestRedeem,
  shareBalance,
}: {
  canRequestRedeem: boolean;
  claimableShares: bigint;
  maxRequestRedeem: bigint;
  shareBalance: bigint;
}) {
  if (!canRequestRedeem) {
    return "exit-window-closed";
  }
  if (shareBalance === 0n && claimableShares === 0n) {
    return "nothing-to-exit";
  }
  if (maxRequestRedeem === 0n) {
    return "earlier-exit-pending";
  }
  return undefined;
}
