import { useCanonicalRoute } from "hooks/useCanonicalRoute";
import { type ReactNode } from "react";
import { useParams } from "react-router";

export const CanonicalRoute = function <T extends string>({
  basePath,
  children,
  param = "address",
  values,
}: {
  basePath: string;
  children: (canonicalValue: T) => ReactNode;
  param?: string;
  values: T[];
}) {
  const params = useParams();
  const { canonicalValue, redirect } = useCanonicalRoute({
    basePath,
    value: params[param],
    values,
  });

  if (redirect) {
    return redirect;
  }

  return children(canonicalValue);
};
