type DepositState = {
  deposits: bigint;
  maxDeposits: bigint;
};

export function getDepositBlockingReason({
  canEntry,
  canRequestDeposit,
  depositState,
  hasPendingRequest,
  maxRequestDeposit,
}: {
  canEntry: boolean;
  canRequestDeposit: boolean;
  depositState: DepositState | null;
  hasPendingRequest: boolean;
  maxRequestDeposit: bigint;
}) {
  if (depositState === null || !canRequestDeposit || !canEntry) {
    return "deposits-closed";
  }
  if (depositState.deposits >= depositState.maxDeposits) {
    return "cap-reached";
  }
  if (maxRequestDeposit === 0n && hasPendingRequest) {
    return "earlier-request-pending";
  }
  return undefined;
}
