import * as Sentry from "@sentry/react";
import { normalizePath } from "i18n/path";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { useLocation } from "react-router";
import { isReloadingForNewBuild } from "utils/reloadForNewBuild";
import { type Connector, useAccountEffect } from "wagmi";

const PageViewDeferralContext = createContext<
  ((id: string, isDeferred: boolean) => void) | undefined
>(undefined);

export function useDeferPageView(isDeferred: boolean) {
  const setDeferral = useContext(PageViewDeferralContext);
  const id = useId();

  if (!setDeferral) {
    throw new Error("useDeferPageView must be used within AnalyticsTracker");
  }

  useEffect(
    function updatePageViewDeferral() {
      if (isDeferred) {
        setDeferral(id, true);
      }

      return function clearPageViewDeferral() {
        setDeferral(id, false);
      };
    },
    [id, isDeferred, setDeferral],
  );
}

export function AnalyticsTracker({
  children,
  enabled = true,
}: {
  children: ReactNode;
  enabled?: boolean;
}) {
  const { pathname } = useLocation();
  const url = normalizePath(pathname);
  const [deferredIds, setDeferredIds] = useState<Set<string>>(() => new Set());
  const deferredIdsRef = useRef(deferredIds);
  const previousUrlRef = useRef<string | undefined>(undefined);
  const trackedUrlRef = useRef<string | undefined>(undefined);
  const setDeferral = useCallback(function (id: string, isDeferred: boolean) {
    const currentIds = deferredIdsRef.current;
    if (currentIds.has(id) === isDeferred) {
      return;
    }

    const nextIds = new Set(currentIds);
    if (isDeferred) {
      nextIds.add(id);
    } else {
      nextIds.delete(id);
    }

    deferredIdsRef.current = nextIds;
    setDeferredIds(nextIds);
  }, []);

  useEffect(
    function trackPageView() {
      if (previousUrlRef.current !== url) {
        previousUrlRef.current = url;
        trackedUrlRef.current = undefined;
      }

      if (
        enabled &&
        url !== "/" &&
        !isReloadingForNewBuild() &&
        deferredIds.size === 0
      ) {
        queueMicrotask(function checkCurrentPath() {
          if (
            enabled &&
            deferredIdsRef.current.size === 0 &&
            trackedUrlRef.current !== url &&
            window.location.pathname === pathname
          ) {
            if (window.umami) {
              window.umami.track((props) => ({ ...props, url }));
              trackedUrlRef.current = url;
            }
          }
        });
      }
    },
    [deferredIds, enabled, pathname, url],
  );

  useAccountEffect({
    onConnect: useCallback(
      function ({
        connector,
        isReconnected,
      }: {
        connector: Connector;
        isReconnected: boolean;
      }) {
        if (!enabled) {
          return;
        }

        Sentry.setTag("evm wallet", connector.name);
        if (!isReconnected) {
          window.umami?.track("evm connected", { wallet: connector.name });
        }
      },
      [enabled],
    ),
    onDisconnect: useCallback(
      function () {
        if (enabled) {
          Sentry.setTag("evm wallet", undefined);
        }
      },
      [enabled],
    ),
  });

  return (
    <PageViewDeferralContext.Provider value={setDeferral}>
      {children}
    </PageViewDeferralContext.Provider>
  );
}
