type Epoch = {
  accrualInterval: { end: bigint; start: bigint };
  end: bigint;
  entryWindow: { end: bigint; start: bigint };
  exitWindow: { end: bigint; start: bigint };
  start: bigint;
};

export function getEpochPhase({
  epoch,
  now,
}: {
  epoch: Epoch | null;
  now: bigint;
}) {
  if (epoch === null) {
    return {
      isAccruing: false,
      isInEntryWindow: false,
      isInExitWindow: false,
      phase: "no-epoch" as const,
    };
  }

  const isInActiveEpoch = now >= epoch.start && now < epoch.end;

  if (!isInActiveEpoch) {
    return {
      isAccruing: false,
      isInEntryWindow: false,
      isInExitWindow: false,
      phase: "limbo" as const,
    };
  }

  return {
    isAccruing:
      now >= epoch.accrualInterval.start && now < epoch.accrualInterval.end,
    isInEntryWindow:
      now >= epoch.entryWindow.start && now < epoch.entryWindow.end,
    isInExitWindow: now >= epoch.exitWindow.start && now < epoch.exitWindow.end,
    phase: "active" as const,
  };
}
