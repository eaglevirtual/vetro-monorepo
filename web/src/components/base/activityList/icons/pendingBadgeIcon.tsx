import { Spinner } from "../../spinner";

export const PendingBadgeIcon = () => (
  <span
    aria-hidden="true"
    className="flex size-full items-center justify-center"
  >
    <Spinner size="small" />
  </span>
);
