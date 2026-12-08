import type { Address } from "viem";

import { sVetBtcAddress, sVusdAddress } from "./stakingVaultAddresses.ts";
import type { Gateway } from "./types.ts";

// A hand-maintained copy of the protocol graph on Ethereum mainnet, for
// faster rendering times skipping initial reading for on-chain values.
export const gateways: Gateway[] = [
  {
    // VUSD gateway
    address: "0xDaD503f8B9d42bb7af3AfC588358D30163e4416F",
    pegBaseSymbol: "USD",
    // VUSD
    peggedToken: "0xCa83DDE9c22254f58e771bE5E157773212AcBAc3",
    stakingVault: sVusdAddress,
    treasury: "0x32e947FE3A8e978FBE1CEEab8d51bC7a9c881b3e",
    whitelistedTokens: [
      // USDT
      "0xdAC17F958D2ee523a2206206994597C13D831ec7",
      // USDC
      "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
      // frxUSD
      "0xCAcd6fd266aF91b8AeD52aCCc382b4e165586E29",
    ],
  },
  {
    // vetBTC gateway
    address: "0xCBA2Ffa0AC52d7871a4221a871793Eb788013faB",
    pegBaseSymbol: "BTC",
    // vetBTC
    peggedToken: "0xf196C68233464A16CFDa319a47c21f4cECa62001",
    stakingVault: sVetBtcAddress,
    treasury: "0x90022E45A1E5106D2be132456ea5712490cdB3CF",
    whitelistedTokens: [
      // WBTC
      "0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599",
      // cbBTC
      "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf",
      // hemiBTC
      "0x06ea695B91700071B161A434fED42D1DcbAD9f00",
    ],
  },
];

export const gatewayAddresses: Address[] = gateways.map(
  (gateway) => gateway.address,
);
