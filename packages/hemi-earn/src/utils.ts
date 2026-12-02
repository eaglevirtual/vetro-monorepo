import { type Hex, getAddress, hexToNumber, size, slice } from "viem";

// Mirrors MSG_DEPOSIT_REQUEST and MSG_REDEEM_REQUEST in the Agent's Constants.sol.
const depositRequestType = 1;
const redeemRequestType = 2;

// The Agent adds msg.value to the fee it stored with the request, so only the
// shortfall is sent. A stored fee above the quote needs no top-up.
export const resolveTopUp = ({
  quote,
  storedFee,
}: {
  quote: bigint;
  storedFee: bigint;
}) => (quote > storedFee ? quote - storedFee : 0n);

// Decodes the packed request message that the Agent stores in a failed request. Layout from
// the Agent's CrossChainMessages.sol: type(1) | requestId(32) | caller(20) | operator(20) |
// remoteShare or tokenOut(20) | amountOutMin(32) | isInstant(1, redeem only).
export const decodeRequestMessage = function (message: Hex) {
  const type = size(message) > 0 ? hexToNumber(slice(message, 0, 1)) : 0;
  const isDeposit = type === depositRequestType && size(message) >= 125;
  const isRedeem = type === redeemRequestType && size(message) >= 126;

  if (!isDeposit && !isRedeem) {
    throw new Error("unsupported request message");
  }

  const caller = getAddress(slice(message, 33, 53));
  const operator = getAddress(slice(message, 53, 73));
  const token = getAddress(slice(message, 73, 93));

  if (isDeposit) {
    return { caller, kind: "deposit", operator, remoteShare: token } as const;
  }

  return {
    caller,
    isInstant: hexToNumber(slice(message, 125, 126)) !== 0,
    kind: "redeem",
    operator,
    tokenOut: token,
  } as const;
};

// A smaller allowance than what the transaction pulls would revert on transfer, so
// it is rejected rather than silently corrected — the caller has a bug to fix.
export const resolveApprovalAmount = function ({
  approvalAmount,
  required,
}: {
  approvalAmount: bigint | undefined;
  required: bigint;
}) {
  if (approvalAmount !== undefined && approvalAmount < required) {
    throw new Error(
      `approval amount ${approvalAmount} is below the required ${required}`,
    );
  }
  return approvalAmount ?? required;
};
