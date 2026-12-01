import { normalizePath } from "i18n/path";
import { useEffect, useRef } from "react";
import { useLocation } from "react-router";
import { isReloadingForNewBuild } from "utils/reloadForNewBuild";

export function usePageView(isReady = true) {
  const { pathname } = useLocation();
  const url = normalizePath(pathname);
  const tracked = useRef(false);

  useEffect(
    function trackPageView() {
      if (isReady && !tracked.current && !isReloadingForNewBuild()) {
        window.umami?.track((props) => ({ ...props, url }));
        tracked.current = true;
      }
    },
    [isReady, url],
  );
}
