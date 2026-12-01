import type { Token } from "@vetro-protocol/core";
import { Drawer } from "components/base/drawer";
import { DrawerLoader } from "components/base/drawer/drawerLoader";
import { Toast } from "components/base/toast";
import type { TransactionStep } from "components/earn/transactionProgressDrawer";
import { GeoRestrictedButton } from "components/geoRestrictedButton";
import { useActivityTracking } from "hooks/useActivityTracking";
import { useCloseOnSuccess } from "hooks/useCloseOnSuccess";
import {
  type CancelExitRequestEmitter,
  useCancelExitRequest,
} from "pages/earn/hooks/targetYieldPool/useCancelExitRequest";
import { useCancelExitRequestFees } from "pages/earn/hooks/targetYieldPool/useCancelExitRequestFees";
import { useEpochActions } from "pages/earn/hooks/targetYieldPool/useEpochActions";
import { useRedeemRequest } from "pages/earn/hooks/targetYieldPool/useRedeemRequest";
import { Suspense, useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { lazyWithReload } from "utils/lazyWithReload";
import { combineQueryResults } from "utils/queries";
import { formatAmount } from "utils/token";
import type { Address } from "viem";

const CancelExitProgressDrawer = lazyWithReload(() =>
  import("components/earn/cancelExitProgressDrawer").then((m) => ({
    default: m.CancelExitProgressDrawer,
  })),
);

type Props = {
  peggedToken: Token;
  shareToken: Token;
  stakingVaultAddress: Address;
};

export const CancelExitRequest = function ({
  peggedToken,
  shareToken,
  stakingVaultAddress,
}: Props) {
  const { t } = useTranslation();
  const redeemRequest = useRedeemRequest(stakingVaultAddress);
  const epochActions = useEpochActions(stakingVaultAddress);
  const { data } = redeemRequest;
  const shares = data?.shares ?? 0n;
  const canCancel =
    combineQueryResults({
      results: [redeemRequest, epochActions],
      select: ([request, { actions }]) =>
        request.canCancel && actions.canCancelRedeem,
    }).data === true;
  const [cancelStep, setCancelStep] = useState<TransactionStep>("idle");
  const [requestCloseDrawer, setRequestCloseDrawer] = useState(false);
  const [showToast, setShowToast] = useState(false);
  const [submitted, setSubmitted] = useState<{
    assets: bigint;
    shares: bigint;
  } | null>(null);

  const { onCompleted, onFailed, onPending, onTransactionHash } =
    useActivityTracking({
      page: "earn",
      text: t("pages.earn.activity.cancel-exit-text", {
        amount: formatAmount({
          amount: shares,
          decimals: shareToken.decimals,
          isError: false,
        }),
        symbol: shareToken.symbol,
      }),
      title: `${t("nav.earn")} · ${t("pages.earn.fixed-term.cancel-exit-request")}`,
    });

  function handleFailed() {
    setCancelStep("failed");
    onFailed();
  }

  function handleCancelExitRequestEmitter(emitter: CancelExitRequestEmitter) {
    emitter.on("user-signed-cancel-redeem-request", function (hash) {
      onTransactionHash(hash);
      setCancelStep("progress");
      onPending();
    });
    emitter.on("user-signing-cancel-redeem-request-error", handleFailed);
    emitter.on("cancel-redeem-request-failed", handleFailed);
    emitter.on("cancel-redeem-request-failed-validation", handleFailed);
    emitter.on("unexpected-error", handleFailed);
    emitter.on("cancel-redeem-request-transaction-reverted", handleFailed);
    emitter.on("cancel-redeem-request-transaction-succeeded", function () {
      setCancelStep("completed");
      onCompleted();
      setShowToast(true);
    });
  }

  const networkFee = useCancelExitRequestFees({
    enabled: submitted !== null && (canCancel || cancelStep === "completed"),
    stakingVaultAddress,
  });

  const cancelExitRequestMutation = useCancelExitRequest({
    chainId: peggedToken.chainId,
    onEmitter: handleCancelExitRequestEmitter,
    shares,
    stakingVaultAddress,
  });

  const startCloseDrawer = useCallback(() => setRequestCloseDrawer(true), []);

  useCloseOnSuccess({
    onClose: startCloseDrawer,
    success: submitted !== null && cancelStep === "completed",
  });

  const cancel = function () {
    setCancelStep("idle");
    cancelExitRequestMutation.mutate(undefined, { onError: handleFailed });
  };

  const handleCancel = function () {
    if (!canCancel || !data) {
      return;
    }
    setSubmitted({ assets: data.amount, shares: data.shares });
    cancel();
  };

  const handleCloseDrawer = function () {
    setRequestCloseDrawer(false);
    setSubmitted(null);
  };

  return (
    <>
      <GeoRestrictedButton
        disabled={!canCancel || cancelExitRequestMutation.isPending}
        onClick={handleCancel}
        type="button"
        variant="secondary"
      >
        {t("pages.earn.fixed-term.cancel")}
      </GeoRestrictedButton>
      {submitted ? (
        <Drawer
          onClose={handleCloseDrawer}
          requestClose={requestCloseDrawer}
          title={t("pages.earn.fixed-term.cancel-exit-in-progress")}
        >
          <Suspense fallback={<DrawerLoader />}>
            <CancelExitProgressDrawer
              assets={submitted.assets}
              networkFee={networkFee}
              onRetry={
                cancelStep === "failed" && canCancel ? cancel : undefined
              }
              peggedToken={peggedToken}
              shares={submitted.shares}
              shareToken={shareToken}
              transactionStep={cancelStep}
            />
          </Suspense>
        </Drawer>
      ) : null}
      {showToast ? (
        <Toast
          description={t(
            "pages.earn.fixed-term.cancel-exit-toast-description",
            {
              shareSymbol: shareToken.symbol,
            },
          )}
          onClose={() => setShowToast(false)}
          title={t("pages.earn.fixed-term.cancel-exit-toast-title")}
        />
      ) : null}
    </>
  );
};
