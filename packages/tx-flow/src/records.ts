import { deserialize, serialize } from "./codec.ts";

export type FlowStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
};

type Records<T> = Readonly<Record<string, T>>;

export const createRecords = function <T>({
  key,
  storage,
}: {
  key: string;
  storage: FlowStorage | undefined;
}) {
  let cache: Records<T> = {};
  let inMemory = false;

  const read = function () {
    if (!storage || inMemory) {
      return cache;
    }
    try {
      const text = storage.getItem(key);
      cache = text ? deserialize<Records<T>>(text) : {};
    } catch {
      cache = {};
    }
    return cache;
  };

  const write = function (records: Records<T>) {
    cache = records;
    if (!storage) {
      return;
    }
    try {
      storage.setItem(key, serialize(records));
      inMemory = false;
    } catch {
      inMemory = true;
    }
  };

  return {
    list: read,
    remove(id: string) {
      const { [id]: removed, ...rest } = read();
      if (removed !== undefined) {
        write(rest);
      }
    },
    set: (id: string, value: T) => write({ ...read(), [id]: value }),
  };
};
