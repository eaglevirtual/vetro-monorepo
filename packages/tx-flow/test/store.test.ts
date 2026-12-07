import { EventEmitter } from "events";
import type { Client } from "viem";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import { serialize } from "../src/codec.ts";
import { FlowError } from "../src/errors.ts";
import { waitForOutcome } from "../src/outcome.ts";
import type { FlowStorage } from "../src/records.ts";
import { createFlowStore } from "../src/store.ts";
import type {
  EngineFlow,
  FlowDefinition,
  FlowSnapshot,
  WalletClient,
} from "../src/types.ts";

import { account, createSnapshot } from "./fixtures.ts";

type FakeFlow = EngineFlow & {
  crash: (error: Error) => void;
  push: (snapshot: FlowSnapshot) => void;
};

const created = vi.hoisted(() => ({
  flows: [] as FakeFlow[],
  resumeError: undefined as Error | undefined,
  startError: undefined as Error | undefined,
}));

const createFakeFlow = function (initial: FlowSnapshot): FakeFlow {
  let snapshot = initial;
  const emitter = new EventEmitter();
  const plain = (listener: unknown) => listener as (...args: unknown[]) => void;
  const flow: FakeFlow = {
    can: () => true,
    crash: (error) => emitter.emit("unexpected-error", error),
    dispose: vi.fn(() => emitter.emit("flow-disposed")),
    getSnapshot: () => snapshot,
    off(event, listener) {
      emitter.off(String(event), plain(listener));
      return flow;
    },
    on(event, listener) {
      emitter.on(String(event), plain(listener));
      return flow;
    },
    push(next) {
      snapshot = next;
      emitter.emit("change", next, {
        from: "running",
        kind: "flow",
        to: next.status,
      });
    },
    send: () => true,
  };
  created.flows.push(flow);
  return flow;
};

vi.mock("../src/engine.ts", () => ({
  engine: {
    resume(_definition: unknown, { snapshot }: { snapshot: FlowSnapshot }) {
      if (created.resumeError) {
        throw created.resumeError;
      }
      return createFakeFlow(snapshot);
    },
    start(
      _definition: unknown,
      {
        clients,
        flowId,
        input,
      }: {
        clients: { wallet: Record<number, WalletClient> };
        flowId: string;
        input: unknown;
      },
    ) {
      if (created.startError) {
        throw created.startError;
      }
      return createFakeFlow({
        ...createSnapshot({ initial: "send", input }),
        account: Object.values(clients.wallet)[0]!.account.address,
        flowId,
      });
    },
  },
}));

const otherAccount = "0x0000000000000000000000000000000000000002";
const definition = { type: "test" } as FlowDefinition<unknown, object, "test">;
const key = "flows";
const savedKey = `${key}:${account.toLowerCase()}`;
const meta = { label: "Send 1 ETH" };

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

const clientsOf = (address: string) => ({
  public: { 31337: {} as Client },
  wallet: { 31337: { account: { address } } as WalletClient },
});

const createStore = (storage: FlowStorage) =>
  createFlowStore({ definitions: [definition], key, storage });

const startIn = (store: ReturnType<typeof createStore>) =>
  store.start("test", { clients: clientsOf(account), input: {}, meta });

let storage: FlowStorage;

beforeEach(function () {
  vi.stubGlobal("navigator", {});
  created.flows.length = 0;
  created.resumeError = undefined;
  created.startError = undefined;
  ({ storage } = createStorage());
});

afterEach(function () {
  vi.unstubAllGlobals();
});

describe("createFlowStore", function () {
  it("saves a started flow with its meta", function () {
    const store = createStore(storage);
    const { flowId } = startIn(store);
    expect(store.get(flowId)).toMatchObject({ flowId, meta });
    expect(storage.getItem(savedKey)).toContain(flowId);
  });

  it("saves each new snapshot and notifies the listeners", async function () {
    const store = createStore(storage);
    const { flow, flowId } = startIn(store);
    const listener = vi.fn();
    store.subscribe(listener);
    const paused = { ...flow.getSnapshot(), retry: "resend", status: "paused" };
    (flow as unknown as FakeFlow).push(paused as FlowSnapshot);
    expect(listener).toHaveBeenCalledTimes(1);
    await createStore(storage).restore(clientsOf(account));
    expect(created.flows.at(-1)!.getSnapshot()).toMatchObject({
      flowId,
      status: "paused",
    });
  });

  it("calls the flow listeners one time for each started flow", function () {
    const store = createStore(storage);
    const listener = vi.fn();
    store.onFlow(listener);
    const { flowId } = startIn(store);
    expect(listener).toHaveBeenCalledExactlyOnceWith(store.get(flowId));
  });

  it("disposes a removed flow and deletes its saved copy", function () {
    const store = createStore(storage);
    const { flowId } = startIn(store);
    store.remove(flowId);
    expect(created.flows.at(-1)!.dispose).toHaveBeenCalledOnce();
    expect(store.get(flowId)).toBeUndefined();
    expect(storage.getItem(savedKey)).not.toContain(flowId);
  });

  it("throws when two definitions have the same type", function () {
    expect(() =>
      createFlowStore({ definitions: [definition, definition], key, storage }),
    ).toThrow('Two flow definitions have the type "test"');
  });

  it("returns the same list until a flow is added or removed", function () {
    const store = createStore(storage);
    const { flowId } = startIn(store);
    const list = store.list();
    expect(store.list()).toBe(list);
    store.remove(flowId);
    expect(store.list()).not.toBe(list);
    expect(store.list()).toEqual([]);
  });
});

describe("createFlowStore after a reload", function () {
  it("resumes a saved flow with its meta and its last snapshot", async function () {
    const { flowId } = startIn(createStore(storage));
    const store = createStore(storage);
    const listener = vi.fn();
    store.onFlow(listener);
    await store.restore(clientsOf(account));
    expect(store.list()).toMatchObject([{ flowId, meta }]);
    expect(listener).toHaveBeenCalledExactlyOnceWith(store.get(flowId));
  });

  it("does not resume a flow two times", async function () {
    startIn(createStore(storage));
    const store = createStore(storage);
    await Promise.all([
      store.restore(clientsOf(account)),
      store.restore(clientsOf(account)),
    ]);
    expect(store.list()).toHaveLength(1);
  });

  it("saves the flows of each account under its own key", function () {
    const store = createStore(storage);
    const { flowId } = startIn(store);
    const other = store.start("test", {
      clients: clientsOf(otherAccount),
      input: {},
      meta,
    });
    expect(storage.getItem(savedKey)).toContain(flowId);
    expect(storage.getItem(savedKey)).not.toContain(other.flowId);
    expect(storage.getItem(`${key}:${otherAccount}`)).toContain(other.flowId);
    expect(storage.getItem(key)).toBeNull();
  });

  it("throws on restore when clients has no wallet object", async function () {
    await expect(
      createStore(storage).restore({ public: {} } as never),
    ).rejects.toThrow(
      "clients needs a public and a wallet object, by chain id",
    );
  });

  it("keeps the flows of another account saved until that account connects", async function () {
    const { flowId } = startIn(createStore(storage));
    const store = createStore(storage);
    await store.restore(clientsOf(otherAccount));
    expect(store.list()).toEqual([]);
    await store.restore(clientsOf(account));
    expect(store.list()).toMatchObject([{ flowId }]);
  });

  it("drops a saved flow whose type has no definition", async function () {
    startIn(createStore(storage));
    const store = createFlowStore({ definitions: [], key, storage });
    await store.restore(clientsOf(account));
    expect(store.list()).toEqual([]);
    expect(JSON.parse(storage.getItem(savedKey)!)).toEqual({});
  });

  it("drops a saved flow whose snapshot is not valid", async function () {
    startIn(createStore(storage));
    created.resumeError = new FlowError({
      code: "invalid-snapshot",
      message: "The snapshot is not valid",
    });
    const store = createStore(storage);
    await store.restore(clientsOf(account));
    expect(store.list()).toEqual([]);
    expect(JSON.parse(storage.getItem(savedKey)!)).toEqual({});
  });

  it("keeps a saved flow that the engine cannot resume now", async function () {
    const { flowId } = startIn(createStore(storage));
    created.resumeError = new Error("The flow uses chain 10");
    const store = createStore(storage);
    await store.restore(clientsOf(account));
    expect(store.list()).toEqual([]);
    created.resumeError = undefined;
    await store.restore(clientsOf(account));
    expect(store.list()).toMatchObject([{ flowId }]);
  });
});

describe("createFlowStore with a flow that crashed", function () {
  it("removes the flow and its saved copy", async function () {
    const store = createStore(storage);
    const { flow, flowId } = startIn(store);
    (flow as unknown as FakeFlow).crash(
      new Error('Flow "t" has no step "nope"'),
    );
    await vi.waitFor(() => expect(store.get(flowId)).toBeUndefined());
    expect(storage.getItem(savedKey)).not.toContain(flowId);
  });

  it("rejects waitForOutcome with the error, not with FlowDisposedError", async function () {
    const store = createStore(storage);
    const { flow } = startIn(store);
    const outcome = waitForOutcome(flow);
    const error = new Error('Flow "t" has no step "nope"');
    (flow as unknown as FakeFlow).crash(error);
    await expect(outcome).rejects.toBe(error);
  });
});

describe("createFlowStore with Web Locks", function () {
  // A fake of navigator.locks, so that a test can close the owner tab.
  const createLocks = function () {
    const held = new Set<string>();
    const released: string[] = [];
    const locks = {
      async request(
        name: string,
        _options: { ifAvailable: true },
        callback: (lock: object | null) => Promise<void> | undefined,
      ) {
        if (held.has(name)) {
          callback(null);
          return;
        }
        const done = callback({ name });
        held.add(name);
        await done;
        held.delete(name);
        released.push(name);
      },
    };
    vi.stubGlobal("navigator", { locks });
    return { held, released };
  };

  it("does not resume a flow that another tab owns", async function () {
    const { held } = createLocks();
    const { flowId } = startIn(createStore(storage));
    await vi.waitFor(() => expect(held.has(`${key}:${flowId}`)).toBe(true));
    const otherTab = createStore(storage);
    await otherTab.restore(clientsOf(account));
    expect(otherTab.list()).toEqual([]);
    expect(storage.getItem(savedKey)).toContain(flowId);
  });

  it("resumes the flow when the owner tab closes", async function () {
    const { held } = createLocks();
    const { flowId } = startIn(createStore(storage));
    await vi.waitFor(() => expect(held.has(`${key}:${flowId}`)).toBe(true));
    // A closed tab frees its locks, and its saved flows stay.
    held.delete(`${key}:${flowId}`);
    const otherTab = createStore(storage);
    await otherTab.restore(clientsOf(account));
    expect(otherTab.list()).toMatchObject([{ flowId }]);
    expect(held.has(`${key}:${flowId}`)).toBe(true);
  });

  it("frees the lock when the flow is removed", async function () {
    const { held, released } = createLocks();
    const store = createStore(storage);
    const { flowId } = startIn(store);
    await vi.waitFor(() => expect(held.has(`${key}:${flowId}`)).toBe(true));
    store.remove(flowId);
    await vi.waitFor(() => expect(released).toEqual([`${key}:${flowId}`]));
    expect(held.has(`${key}:${flowId}`)).toBe(false);
  });

  it("starts the flow and frees its lock on remove when a listener throws", async function () {
    const { held, released } = createLocks();
    const deferred: (() => void)[] = [];
    const queueMicrotask = vi
      .spyOn(globalThis, "queueMicrotask")
      .mockImplementation((callback) => deferred.push(callback));
    onTestFinished(() => queueMicrotask.mockRestore());
    const store = createStore(storage);
    store.subscribe(function () {
      throw new Error("subscribe failed");
    });
    store.onFlow(function () {
      throw new Error("onFlow failed");
    });
    const { flowId } = startIn(store);
    expect(store.list()).toMatchObject([{ flowId }]);
    await vi.waitFor(() => expect(held.has(`${key}:${flowId}`)).toBe(true));
    store.remove(flowId);
    await vi.waitFor(() => expect(released).toEqual([`${key}:${flowId}`]));
    const errors = deferred.map(function (callback) {
      try {
        callback();
        return undefined;
      } catch (error) {
        return (error as Error).message;
      }
    });
    expect(errors).toEqual([
      "subscribe failed",
      "onFlow failed",
      "subscribe failed",
    ]);
  });

  it("frees the lock when a saved record has no snapshot", async function () {
    const { held, released } = createLocks();
    const flowId = "malformed";
    storage.setItem(savedKey, serialize({ [flowId]: { meta } }));
    const store = createStore(storage);
    await store.restore(clientsOf(account));
    await vi.waitFor(() => expect(released).toEqual([`${key}:${flowId}`]));
    expect(held.has(`${key}:${flowId}`)).toBe(false);
    expect(store.list()).toEqual([]);
  });

  it("asks for no lock when the start throws", function () {
    const requested = vi.fn();
    vi.stubGlobal("navigator", { locks: { request: requested } });
    created.startError = new Error("No input");
    expect(() => startIn(createStore(storage))).toThrow("No input");
    expect(requested).not.toHaveBeenCalled();
  });

  it("does not resume a flow when the lock fails", async function () {
    const { flowId } = startIn(createStore(storage));
    vi.stubGlobal("navigator", {
      locks: { request: () => Promise.reject(new Error("SecurityError")) },
    });
    const otherTab = createStore(storage);
    await otherTab.restore(clientsOf(account));
    expect(otherTab.list()).toEqual([]);
    expect(storage.getItem(savedKey)).toContain(flowId);
  });
});
