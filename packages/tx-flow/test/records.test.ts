import { describe, expect, it } from "vitest";

import { createRecords, type FlowStorage } from "../src/records.ts";

const key = "flows";

const createStorage = function () {
  const items = new Map<string, string>();
  const storage: FlowStorage = {
    getItem: (name) => items.get(name) ?? null,
    setItem(name, value) {
      items.set(name, value);
    },
  };
  return { items, storage };
};

describe("records", function () {
  it("saves records with bigints and reads them in a new store", function () {
    const { storage } = createStorage();
    createRecords<{ amount: bigint }>({ key, storage }).set("a", {
      amount: 12n,
    });
    expect(createRecords({ key, storage }).list()).toEqual({
      a: { amount: 12n },
    });
  });

  it("removes a record", function () {
    const { storage } = createStorage();
    const records = createRecords<number>({ key, storage });
    records.set("a", 1);
    records.set("b", 2);
    records.remove("a");
    expect(createRecords({ key, storage }).list()).toEqual({ b: 2 });
  });

  it("keeps a record that another store saved under the same key", function () {
    const { storage } = createStorage();
    const mine = createRecords<number>({ key, storage });
    const other = createRecords<number>({ key, storage });
    mine.set("a", 1);
    other.set("b", 2);
    mine.set("c", 3);
    expect(createRecords({ key, storage }).list()).toEqual({
      a: 1,
      b: 2,
      c: 3,
    });
  });

  it("keeps the records in memory when the storage cannot save", function () {
    const storage: FlowStorage = {
      getItem: () => null,
      setItem() {
        throw new Error("Quota exceeded");
      },
    };
    const records = createRecords<number>({ key, storage });
    records.set("a", 1);
    expect(records.list()).toEqual({ a: 1 });
  });

  it("reads no records when the storage cannot read or has bad text", function () {
    const blocked: FlowStorage = {
      getItem() {
        throw new Error("Blocked");
      },
      setItem: () => undefined,
    };
    const { items, storage } = createStorage();
    items.set(key, "{bad");
    expect(createRecords({ key, storage: blocked }).list()).toEqual({});
    expect(createRecords({ key, storage }).list()).toEqual({});
  });

  it("keeps the records in memory with no storage", function () {
    const records = createRecords<number>({ key, storage: undefined });
    records.set("a", 1);
    expect(records.list()).toEqual({ a: 1 });
  });
});
