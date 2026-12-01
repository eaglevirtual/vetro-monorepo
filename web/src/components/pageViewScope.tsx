import { normalizePath } from "i18n/path";
import {
  createContext,
  type ReactNode,
  type RefObject,
  useLayoutEffect,
  useRef,
} from "react";
import { useLocation } from "react-router";

export const PageViewContext = createContext<RefObject<
  string | undefined
> | null>(null);

export const PageViewScope = function ({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const url = normalizePath(pathname);
  const trackedUrl = useRef<string | undefined>(undefined);

  useLayoutEffect(
    function resetPageView() {
      trackedUrl.current = undefined;
    },
    [url],
  );

  return (
    <PageViewContext.Provider value={trackedUrl}>
      {children}
    </PageViewContext.Provider>
  );
};
