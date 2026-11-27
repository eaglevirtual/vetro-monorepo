import {
  type DisclaimerComponent,
  getDefaultConfig,
  RainbowKitProvider,
} from "@rainbow-me/rainbowkit";
import {
  binanceWallet,
  // coinbaseWallet is deprecated in favor of baseAccount (no removal date
  // announced). baseAccount is a different UX (passkey-based smart wallet, no
  // extension/QR support), so this is a product decision, not a simple rename.
  coinbaseWallet,
  metaMaskWallet,
  rainbowWallet,
  safeWallet,
  walletConnectWallet,
} from "@rainbow-me/rainbowkit/wallets";
import { QueryClientProvider } from "@tanstack/react-query";
import { createRpcTransport, vetroLinks } from "@vetro-protocol/core";
import { Trans } from "react-i18next";
import { WagmiProvider } from "wagmi";

import {
  ExternalLink,
  inlineLinkClassName,
} from "../components/base/externalLink";
import { allChains } from "../networks";

import { queryClient } from "./queryClient";

export const config = getDefaultConfig({
  appIcon: "https://app.vetro.org/vetroLogo.png",
  appName: "Vetro",
  appUrl: "https://app.vetro.org",
  chains: allChains,
  projectId: import.meta.env.VITE_WALLET_CONNECT_PROJECT_ID,
  transports: Object.fromEntries(
    allChains.map((chain) => [chain.id, createRpcTransport(chain)]),
  ),
  wallets: [
    {
      groupName: "Popular",
      wallets: [
        safeWallet,
        metaMaskWallet,
        binanceWallet,
        coinbaseWallet,
        rainbowWallet,
        walletConnectWallet,
      ],
    },
  ],
});

const WalletDisclaimer: DisclaimerComponent = ({ Text }) => (
  <Text>
    <Trans
      components={{
        privacy: (
          <ExternalLink
            className={inlineLinkClassName}
            href={vetroLinks.privacyPolicyUrl}
          />
        ),
        terms: (
          <ExternalLink
            className={inlineLinkClassName}
            href={vetroLinks.termsOfUseUrl}
          />
        ),
      }}
      i18nKey="common.wallet-disclaimer"
    />
  </Text>
);

export const Web3Provider = ({ children }: { children: React.ReactNode }) => (
  <WagmiProvider config={config}>
    <QueryClientProvider client={queryClient}>
      <RainbowKitProvider appInfo={{ disclaimer: WalletDisclaimer }}>
        {children}
      </RainbowKitProvider>
    </QueryClientProvider>
  </WagmiProvider>
);
