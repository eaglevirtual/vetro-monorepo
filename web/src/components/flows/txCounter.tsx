import { Button } from "components/base/button";
import { Spinner } from "components/base/spinner";
import { ExclamationTriangleIcon } from "components/icons/exclamationTriangleIcon";
import { useTranslation } from "react-i18next";

type Props = {
  count: number;
  needsAttention: boolean;
  onClick: VoidFunction;
};

export function TxCounter({ count, needsAttention, onClick }: Props) {
  const { t } = useTranslation();
  return (
    <Button
      aria-label={t(
        needsAttention
          ? "common.transactions-need-attention"
          : "common.transactions-in-progress",
        { count },
      )}
      onClick={onClick}
      size="xSmall"
      variant="secondary"
    >
      {needsAttention ? (
        <span className="text-rose-500 *:size-4">
          <ExclamationTriangleIcon />
        </span>
      ) : (
        <Spinner />
      )}
      {count}
    </Button>
  );
}
