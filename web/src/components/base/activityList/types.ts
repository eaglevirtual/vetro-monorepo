export type ActivityPage = "borrow" | "bridge" | "earn" | "swap";

type ActivityStatus = "completed" | "failed" | "pending";

type ActivityBadge = ActivityStatus | "attention";

export type ActivityRow = {
  badge: ActivityBadge;
  date?: number;
  href?: string;
  id: string;
  onClick?: VoidFunction;
  onDismiss?: VoidFunction;
  page: ActivityPage;
  text: string;
  title: string;
};

export type Activity = {
  date: number;
  page: ActivityPage;
  status: ActivityStatus;
  text: string;
  title: string;
  txHash: string;
};
