export const treasuryAbi = [
  {
    inputs: [],
    name: "KEEPER_ROLE",
    outputs: [
      {
        internalType: "bytes32",
        name: "",
        type: "bytes32",
      },
    ],
    stateMutability: "view",
    type: "function",
  },
  {
    inputs: [
      {
        internalType: "address",
        name: "token_",
        type: "address",
      },
    ],
    name: "getPrice",
    outputs: [
      {
        internalType: "uint256",
        name: "_latestPrice",
        type: "uint256",
      },
      {
        internalType: "uint256",
        name: "_unitPrice",
        type: "uint256",
      },
    ],
    stateMutability: "view",
    type: "function",
  },
  {
    inputs: [],
    name: "reserve",
    outputs: [
      {
        internalType: "uint256",
        name: "",
        type: "uint256",
      },
    ],
    stateMutability: "view",
    type: "function",
  },
  {
    inputs: [
      {
        internalType: "address",
        name: "token",
        type: "address",
      },
    ],
    name: "tokenConfig",
    outputs: [
      {
        internalType: "address",
        name: "vault",
        type: "address",
      },
      {
        internalType: "address",
        name: "oracle",
        type: "address",
      },
      {
        internalType: "uint256",
        name: "stalePeriod",
        type: "uint256",
      },
      {
        internalType: "bool",
        name: "depositActive",
        type: "bool",
      },
      {
        internalType: "bool",
        name: "withdrawActive",
        type: "bool",
      },
      {
        internalType: "uint8",
        name: "decimals",
        type: "uint8",
      },
    ],
    stateMutability: "view",
    type: "function",
  },
  {
    inputs: [],
    name: "whitelistedTokens",
    outputs: [
      {
        internalType: "address[]",
        name: "",
        type: "address[]",
      },
    ],
    stateMutability: "view",
    type: "function",
  },
  {
    inputs: [
      {
        internalType: "address",
        name: "token_",
        type: "address",
      },
    ],
    name: "withdrawable",
    outputs: [
      {
        internalType: "uint256",
        name: "",
        type: "uint256",
      },
    ],
    stateMutability: "view",
    type: "function",
  },
  { inputs: [], name: "AccessControlBadConfirmation", type: "error" },
  {
    inputs: [{ internalType: "uint48", name: "schedule", type: "uint48" }],
    name: "AccessControlEnforcedDefaultAdminDelay",
    type: "error",
  },
  {
    inputs: [],
    name: "AccessControlEnforcedDefaultAdminRules",
    type: "error",
  },
  {
    inputs: [
      { internalType: "address", name: "defaultAdmin", type: "address" },
    ],
    name: "AccessControlInvalidDefaultAdmin",
    type: "error",
  },
  {
    inputs: [
      { internalType: "address", name: "account", type: "address" },
      { internalType: "bytes32", name: "neededRole", type: "bytes32" },
    ],
    name: "AccessControlUnauthorizedAccount",
    type: "error",
  },
  { inputs: [], name: "AddToListFailed", type: "error" },
  { inputs: [], name: "AddressIsZero", type: "error" },
  { inputs: [], name: "AssetMismatch", type: "error" },
  { inputs: [], name: "BalanceShouldBeZero", type: "error" },
  {
    inputs: [{ internalType: "address", name: "caller", type: "address" }],
    name: "CallerIsNotAuthorized",
    type: "error",
  },
  {
    inputs: [{ internalType: "address", name: "", type: "address" }],
    name: "DepositIsPaused",
    type: "error",
  },
  { inputs: [], name: "InvalidOraclePrice", type: "error" },
  { inputs: [], name: "InvalidPriceTolerance", type: "error" },
  { inputs: [], name: "InvalidStalePeriod", type: "error" },
  {
    inputs: [{ internalType: "uint8", name: "", type: "uint8" }],
    name: "InvalidTokenDecimals",
    type: "error",
  },
  { inputs: [], name: "MaxWhitelistedTokensReached", type: "error" },
  { inputs: [], name: "PeggedTokenMismatch", type: "error" },
  {
    inputs: [
      { internalType: "uint256", name: "latestPrice", type: "uint256" },
      { internalType: "uint256", name: "priceUpperBound", type: "uint256" },
      { internalType: "uint256", name: "priceLowerBound", type: "uint256" },
    ],
    name: "PriceExceedTolerance",
    type: "error",
  },
  { inputs: [], name: "ReentrancyGuardReentrantCall", type: "error" },
  { inputs: [], name: "RemoveFromListFailed", type: "error" },
  { inputs: [], name: "ReservedToken", type: "error" },
  {
    inputs: [
      { internalType: "uint8", name: "bits", type: "uint8" },
      { internalType: "uint256", name: "value", type: "uint256" },
    ],
    name: "SafeCastOverflowedUintDowncast",
    type: "error",
  },
  {
    inputs: [{ internalType: "address", name: "token", type: "address" }],
    name: "SafeERC20FailedOperation",
    type: "error",
  },
  {
    inputs: [{ internalType: "address", name: "oracle", type: "address" }],
    name: "StalePrice",
    type: "error",
  },
  { inputs: [], name: "SwapperNotSet", type: "error" },
  { inputs: [], name: "TreasuryNotMigrated", type: "error" },
  {
    inputs: [{ internalType: "address", name: "", type: "address" }],
    name: "UnsupportedToken",
    type: "error",
  },
  {
    inputs: [{ internalType: "address", name: "", type: "address" }],
    name: "WithdrawIsPaused",
    type: "error",
  },
] as const;
