import { ActivityItem } from "./activityItem";
import { ActivityListEmptyState } from "./activityListEmptyState";
import type { ActivityRow } from "./types";

type Props = {
  hasTransactions: boolean;
  items: ActivityRow[];
  onResetFilters: VoidFunction;
};

export const ActivityList = ({
  hasTransactions,
  items,
  onResetFilters,
}: Props) =>
  items.length > 0 ? (
    <>
      <div className="absolute inset-0 overflow-y-auto px-4 pt-6 md:px-6">
        <div className="flex flex-col pb-6">
          {items.map(({ id, ...item }) => (
            <ActivityItem key={id} {...item} />
          ))}
        </div>
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-9 bg-linear-to-b from-transparent to-gray-50 to-80%" />
    </>
  ) : (
    <ActivityListEmptyState
      hasTransactions={hasTransactions}
      onResetFilters={onResetFilters}
    />
  );
