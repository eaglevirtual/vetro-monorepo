import { PageViewContext } from "components/pageViewScope";
import { normalizePath } from "i18n/path";
import { useContext, useEffect, useRef } from "react";
import { useLocation } from "react-router";
import { isReloadingForNewBuild } from "utils/reloadForNewBuild";

export function usePageView(isReady = true) {
  const { pathname } = useLocation();
  const url = normalizePath(pathname);
  const localTrackedUrl = useRef<string | undefined>(undefined);
  const trackedUrl = useContext(PageViewContext) ?? localTrackedUrl;

  useEffect(
    function trackPageView() {
      if (
        isReady &&
        url !== "/" &&
        trackedUrl.current !== url &&
        !isReloadingForNewBuild()
      ) {
        window.umami?.track((props) => ({ ...props, url }));
        trackedUrl.current = url;
      }
    },
    [isReady, trackedUrl, url],
  );
}
