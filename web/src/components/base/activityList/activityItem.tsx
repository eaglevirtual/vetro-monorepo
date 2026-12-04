import { useTranslation } from "react-i18next";

import { formatShortDate } from "../../../utils/date";
import { TrashIcon } from "../../icons/trashIcon";
import { BorrowIcon } from "../../navbar/borrowIcon";
import { BridgeIcon } from "../../navbar/bridgeIcon";
import { EarnIcon } from "../../navbar/earnIcon";
import { SwapIcon } from "../../navbar/swapIcon";
import { ButtonIcon } from "../button";
import { ExternalLink } from "../externalLink";

import { AttentionBadgeIcon } from "./icons/attentionBadgeIcon";
import { CompletedBadgeIcon } from "./icons/completedBadgeIcon";
import { FailedBadgeIcon } from "./icons/failedBadgeIcon";
import { PendingBadgeIcon } from "./icons/pendingBadgeIcon";
import type { ActivityRow } from "./types";

const pageIcons = {
  borrow: BorrowIcon,
  bridge: BridgeIcon,
  earn: EarnIcon,
  swap: SwapIcon,
} as const;

const badgeIcons = {
  attention: AttentionBadgeIcon,
  completed: CompletedBadgeIcon,
  failed: FailedBadgeIcon,
  pending: PendingBadgeIcon,
} as const;

type Props = Omit<ActivityRow, "id">;

export function ActivityItem({
  badge,
  date,
  href,
  onClick,
  onDismiss,
  page,
  text,
  title,
}: Props) {
  const { i18n, t } = useTranslation();
  const PageIcon = pageIcons[page];
  const BadgeIcon = badgeIcons[badge];
  const badgeLabels = {
    attention: t("pages.wallet.activity-badge.attention"),
    completed: t("pages.wallet.activity-badge.completed"),
    failed: t("pages.wallet.activity-badge.failed"),
    pending: t("pages.wallet.activity-badge.pending"),
  };

  const className =
    "flex items-center gap-3 overflow-hidden rounded-lg p-3 transition-colors hover:bg-gray-100 hover:shadow-bs";

  const innerContent = (
    <>
      <div className="relative flex size-10 shrink-0 items-center justify-center rounded-full bg-blue-100">
        <PageIcon className="size-5 text-blue-600" />
        <div className="absolute -right-0.5 -bottom-0.5 size-4 rounded-full bg-white">
          <BadgeIcon />
          <span className="sr-only">{badgeLabels[badge]}</span>
        </div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center justify-between">
          <span className="text-xsm text-gray-500">{title}</span>
          {date !== undefined && (
            <span className="text-xsm shrink-0 text-gray-500">
              {formatShortDate(date, i18n.language)}
            </span>
          )}
        </div>
        <p className="text-xsm font-medium text-gray-900">{text}</p>
      </div>
    </>
  );

  const renderRow = function () {
    if (href) {
      return (
        <ExternalLink className={className} href={href}>
          {innerContent}
        </ExternalLink>
      );
    }
    if (onClick) {
      return (
        <button
          className={`${className} w-full cursor-pointer text-left`}
          onClick={onClick}
          type="button"
        >
          {innerContent}
        </button>
      );
    }
    return <div className={className}>{innerContent}</div>;
  };

  if (!onDismiss) {
    return renderRow();
  }

  return (
    <div className="flex items-center gap-1">
      <div className="min-w-0 flex-1">{renderRow()}</div>
      <ButtonIcon
        aria-label={t("pages.wallet.dismiss-flow", { title })}
        onClick={onDismiss}
        size="xSmall"
        variant="secondary"
      >
        <TrashIcon />
      </ButtonIcon>
    </div>
  );
}
