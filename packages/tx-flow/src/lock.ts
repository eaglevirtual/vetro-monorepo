type Locks = {
  request: (
    name: string,
    options: { ifAvailable: true },
    callback: (lock: object | null) => Promise<void> | undefined,
  ) => Promise<unknown>;
};

// Takes a Web Lock for a flow, so that only one tab runs it.
export const lockFlow = function (name: string) {
  const { locks } =
    (globalThis as { navigator?: { locks?: Locks } }).navigator ?? {};
  if (!locks) {
    return Promise.resolve(() => undefined);
  }
  return new Promise<(() => void) | undefined>(function (resolve, reject) {
    locks
      .request(name, { ifAvailable: true }, function (lock) {
        if (!lock) {
          resolve(undefined);
          return undefined;
        }
        return new Promise<void>((_resolve) => resolve(_resolve));
      })
      .catch(reject);
  }).catch(() => undefined);
};
