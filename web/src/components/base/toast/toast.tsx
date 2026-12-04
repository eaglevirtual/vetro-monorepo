import { CloseIcon } from "components/icons/closeIcon";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Stack } from "../stack";

import { CheckCircleIcon } from "./checkCircleIcon";
import { ErrorCircleIcon } from "./errorCircleIcon";

type ToastVariant = "error" | "success";

const autoCloseDelayMs = 7000;

export type ToastContent = { description: string; title: string };

export type ToastData = {
  action?: ReactNode;
  description?: string;
  id: number | string;
  title: string;
  variant?: ToastVariant;
};

type ToasterProps = {
  autoCloseMs?: number;
  onClose: (id: number | string) => void;
  toasts: ToastData[];
};

type ToastProps = {
  action?: ReactNode;
  autoCloseMs?: number;
  description?: string;
  onClose: VoidFunction;
  title: string;
  variant?: ToastVariant;
};

type ToastCardProps = Omit<ToastProps, "autoCloseMs">;

const ToastCard = function ({
  action,
  description,
  onClose,
  title,
  variant = "success",
}: ToastCardProps) {
  const { t } = useTranslation();

  return (
    <div className="flex items-start gap-3 rounded-lg bg-gray-950 p-3 pr-4">
      <div className="flex h-5 shrink-0 items-center">
        {variant === "error" ? (
          <ErrorCircleIcon className="size-4 text-rose-500" />
        ) : (
          <CheckCircleIcon className="size-4 text-blue-500" />
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="text-sm leading-5 font-medium text-gray-50">{title}</p>
        {description && (
          <p className="text-sm leading-5 text-gray-400">{description}</p>
        )}
        {action}
      </div>
      <button
        aria-label={t("common.close-notification")}
        className="flex h-5 shrink-0 cursor-pointer items-center text-gray-400 transition-colors hover:text-white"
        onClick={onClose}
        type="button"
      >
        <CloseIcon size="small" />
      </button>
    </div>
  );
};

export const Toaster = ({
  autoCloseMs = autoCloseDelayMs,
  onClose,
  toasts,
}: ToasterProps) => (
  <Stack
    autoCloseMs={autoCloseMs}
    items={toasts.map((toast) => ({
      content: <ToastCard {...toast} onClose={() => onClose(toast.id)} />,
      id: toast.id,
    }))}
    onRemove={onClose}
  />
);

export const Toast = ({
  action,
  autoCloseMs,
  description,
  onClose,
  title,
  variant = "success",
}: ToastProps) => (
  <Toaster
    autoCloseMs={autoCloseMs}
    onClose={onClose}
    toasts={[
      {
        action,
        description,
        id: JSON.stringify([variant, title, description]),
        title,
        variant,
      },
    ]}
  />
);
