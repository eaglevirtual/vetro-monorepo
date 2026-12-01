import { marketIds } from "@vetro-protocol/morpho-blue-market";
import { Breadcrumb } from "components/base/breadcrumb";
import { BreadcrumbSelector } from "components/base/breadcrumb/breadcrumbSelector";
import { ButtonLink } from "components/base/button";
import { QueryResult } from "components/base/queryResult";
import { Toast, type ToastContent } from "components/base/toast";
import { BorrowForm } from "components/borrow/borrowForm";
import { ExistingPositionNotice } from "components/borrow/existingPositionNotice";
import { MarketHeader } from "components/borrow/marketHeader";
import { MarketInfoCards } from "components/borrow/marketInfoCards";
import { BorrowIcon } from "components/navbar/borrowIcon";
import { StripedDivider } from "components/stripedDivider";
import { TokenLogo } from "components/tokenLogo";
import { type MarketData, useMarketData } from "hooks/borrow/useMarketData";
import { useMarketsData } from "hooks/borrow/useMarketsData";
import { usePositionInfo } from "hooks/borrow/usePositionInfo";
import { useAmount } from "hooks/useAmount";
import { ErrorPage } from "pages/errorPage";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import Skeleton from "react-loading-skeleton";
import { hasActivePosition } from "utils/borrowPosition";
import type { Hash } from "viem";

const renderMarketItem = (item: MarketData) => (
  <>
    <div className="flex items-center gap-2">
      <TokenLogo
        logoURI={item.collateralToken.logoURI}
        size="small"
        symbol={item.collateralToken.symbol}
      />
      <span>{item.collateralToken.symbol}</span>
    </div>
    <span className="text-gray-500">{item.loanToken.symbol}</span>
  </>
);

const BorrowMarketDetailsLoaded = function ({
  market,
}: {
  market: MarketData;
}) {
  const { t } = useTranslation();
  const { data: allMarkets } = useMarketsData(marketIds);
  const otherMarkets = allMarkets.filter((m) => m.marketId !== market.marketId);
  const { data: position } = usePositionInfo(market.marketId);

  const [borrowInput, onBorrowChange] = useAmount();
  const [collateralInput, onCollateralChange] = useAmount();
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [toast, setToast] = useState<ToastContent | null>(null);

  const hasExistingPosition = hasActivePosition(position);

  return (
    <div className="flex flex-col">
      <Breadcrumb
        items={[
          {
            menu: (
              <ButtonLink href="/borrow" size="xSmall" variant="tertiary">
                <BorrowIcon className="size-4 text-gray-400" />
                {t("nav.borrow")}
              </ButtonLink>
            ),
          },
          {
            menu: (
              <BreadcrumbSelector
                getItemKey={(item) => item.marketId}
                getItemUrl={(item) => `/borrow/${item.marketId}`}
                items={otherMarkets}
                renderItem={renderMarketItem}
                trigger={
                  <>
                    <TokenLogo
                      logoURI={market.collateralToken.logoURI}
                      size="small"
                      symbol={market.collateralToken.symbol}
                    />
                    {market.collateralToken.symbol}
                  </>
                }
                triggerId="breadcrumb-market-selector"
              />
            ),
          },
        ]}
      />
      <MarketHeader
        collateralToken={market.collateralToken}
        loanToken={market.loanToken}
      />
      <div className="flex flex-col-reverse md:flex-row">
        <div className="flex-1 bg-gray-100">
          <MarketInfoCards market={market} />
        </div>
        <div className="bg-gray-100 md:hidden">
          <StripedDivider />
        </div>
        <div className="flex w-full flex-col md:w-[341px] md:border-b md:border-l md:border-gray-200">
          {hasExistingPosition && !isDrawerOpen ? (
            <ExistingPositionNotice />
          ) : (
            <BorrowForm
              borrowInput={borrowInput}
              collateralInput={collateralInput}
              isDrawerOpen={isDrawerOpen}
              market={market}
              onBorrowChange={onBorrowChange}
              onCollateralChange={onCollateralChange}
              onDrawerOpenChange={setIsDrawerOpen}
              onSuccess={setToast}
            />
          )}
        </div>
      </div>
      {toast && (
        <Toast
          description={toast.description}
          onClose={() => setToast(null)}
          title={toast.title}
        />
      )}
    </div>
  );
};

const BorrowMarketDetailsContent = function ({ marketId }: { marketId: Hash }) {
  const marketQuery = useMarketData(marketId);

  return (
    <QueryResult
      data={(market) => <BorrowMarketDetailsLoaded market={market} />}
      error={<ErrorPage trackPageView={false} />}
      loading={
        <div className="p-8">
          <Skeleton count={3} height={40} />
        </div>
      }
      query={marketQuery}
    />
  );
};

export const BorrowMarketDetails = ({ marketId }: { marketId: Hash }) => (
  <BorrowMarketDetailsContent marketId={marketId} />
);
