import * as Sentry from "@sentry/react";
import { useCallback } from "react";
import { type Connector, useAccountEffect } from "wagmi";

export function AnalyticsTracker() {
  useAccountEffect({
    onConnect: useCallback(function ({
      connector,
      isReconnected,
    }: {
      connector: Connector;
      isReconnected: boolean;
    }) {
      Sentry.setTag("evm wallet", connector.name);
      if (!isReconnected) {
        window.umami?.track("evm connected", { wallet: connector.name });
      }
    }, []),
    onDisconnect: useCallback(function () {
      Sentry.setTag("evm wallet", undefined);
    }, []),
  });

  return null;
}
