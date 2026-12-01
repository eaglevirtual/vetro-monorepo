import { createContext, type ReactNode, type RefObject, useRef } from "react";

export const PageViewContext = createContext<RefObject<
  string | undefined
> | null>(null);

export const PageViewScope = function ({ children }: { children: ReactNode }) {
  const trackedUrl = useRef<string | undefined>(undefined);

  return (
    <PageViewContext.Provider value={trackedUrl}>
      {children}
    </PageViewContext.Provider>
  );
};
