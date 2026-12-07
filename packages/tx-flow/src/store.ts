import type { Address } from "viem";

import { assertClientMaps } from "./clients.ts";
import { engine } from "./engine.ts";
import { FlowError } from "./errors.ts";
import { lockFlow } from "./lock.ts";
import { createRecords, type FlowStorage } from "./records.ts";
import type {
  EngineFlow,
  FlowClients,
  FlowDefinition,
  FlowSnapshot,
  RunningFlow,
} from "./types.ts";

type StoredFlow = {
  flow: RunningFlow;
  flowId: string;
  meta: unknown;
};

type FlowRecord = { meta: unknown; snapshot: FlowSnapshot };

type StartParams<Types extends { input: unknown; results: unknown }> = {
  chainId?: number;
  clients: FlowClients;
  from?: keyof Types["results"] & string;
  input: Types["input"];
  meta: unknown;
};

type TypesOf<Definition> = [Definition] extends [
  FlowDefinition<infer Input, infer Results, string>,
]
  ? { input: Input; results: Results }
  : never;

const isSettled = (snapshot: FlowSnapshot) =>
  snapshot.status === "succeeded" || snapshot.status === "abandoned";

// The running flows of this tab, and a saved copy of each one so that a reload
// can resume it. The app decides when a flow leaves the store.
export const createFlowStore = function <
  const Definitions extends readonly { type: string }[],
>({
  definitions,
  key,
  storage,
}: {
  definitions: Definitions;
  key: string;
  storage: FlowStorage | undefined;
}) {
  const byType = new Map<string, Definitions[number]>();
  for (const definition of definitions) {
    if (byType.has(definition.type)) {
      throw new Error(
        `Two flow definitions have the type "${definition.type}"`,
      );
    }
    byType.set(definition.type, definition);
  }
  const recordsByAccount = new Map<
    string,
    ReturnType<typeof createRecords<FlowRecord>>
  >();
  const recordsOf = function (account: Address) {
    const id = account.toLowerCase();
    const records =
      recordsByAccount.get(id) ??
      createRecords<FlowRecord>({ key: `${key}:${id}`, storage });
    recordsByAccount.set(id, records);
    return records;
  };
  const running = new Map<string, StoredFlow>();
  const listeners = new Set<() => void>();
  const flowListeners = new Set<(stored: StoredFlow) => void>();
  const disposers = new Map<string, () => void>();
  const releases = new Map<string, () => void>();
  const lock = (flowId: string) => lockFlow(`${key}:${flowId}`);
  let entries: readonly StoredFlow[] = [];

  const callSafely = function (listener: () => void) {
    try {
      listener();
    } catch (error) {
      queueMicrotask(function () {
        throw error;
      });
    }
  };

  const notify = () => listeners.forEach(callSafely);

  const updateEntries = function () {
    entries = [...running.values()];
  };

  const remove = function (flowId: string) {
    const stored = running.get(flowId);
    if (!stored) {
      return;
    }
    running.delete(flowId);
    updateEntries();
    disposers.get(flowId)?.();
    disposers.delete(flowId);
    recordsOf(stored.flow.getSnapshot().account).remove(flowId);
    releases.get(flowId)?.();
    releases.delete(flowId);
    notify();
  };

  const keepLock = function ({
    flowId,
    release,
  }: {
    flowId: string;
    release: () => void;
  }) {
    if (running.has(flowId)) {
      releases.set(flowId, release);
    } else {
      release();
    }
  };

  const track = function ({
    flow,
    flowId,
    meta,
  }: StoredFlow & { flow: EngineFlow }) {
    const stored: StoredFlow = { flow, flowId, meta };
    disposers.set(flowId, flow.dispose);
    running.set(flowId, stored);
    updateEntries();
    let saved: FlowSnapshot | undefined;
    const save = function () {
      const snapshot = stored.flow.getSnapshot();
      if (running.has(stored.flowId) && snapshot !== saved) {
        saved = snapshot;
        recordsOf(snapshot.account).set(stored.flowId, {
          meta: stored.meta,
          snapshot,
        });
        notify();
      }
    };
    stored.flow.on("change", save);
    stored.flow.on("unexpected-error", () =>
      queueMicrotask(() => remove(stored.flowId)),
    );
    save();
    flowListeners.forEach((listener) => callSafely(() => listener(stored)));
  };

  const resumeRecord = function ({
    clients,
    flowId,
    record,
    records,
  }: {
    clients: FlowClients;
    flowId: string;
    record: FlowRecord;
    records: ReturnType<typeof recordsOf>;
  }) {
    try {
      const definition = byType.get(record.snapshot.type);
      if (!definition || isSettled(record.snapshot)) {
        records.remove(flowId);
        return;
      }
      // A definition has the types that its own snapshots were made with.
      const flow = engine.resume(
        definition as FlowDefinition<unknown, object>,
        { clients, snapshot: record.snapshot },
      );
      track({
        flow: flow as unknown as EngineFlow,
        flowId,
        meta: record.meta,
      });
    } catch (error) {
      // Keep a flow that cannot resume now, for example with no client for its
      // chain: its transaction can still be pending.
      if (error instanceof FlowError && error.code === "invalid-snapshot") {
        records.remove(flowId);
      }
    }
  };

  return {
    get: (flowId: string) => running.get(flowId),
    list: () => entries,
    // Calls the listener with each flow that starts or resumes, after its first
    // save.
    onFlow(listener: (stored: StoredFlow) => void) {
      flowListeners.add(listener);
      return function () {
        flowListeners.delete(listener);
      };
    },
    remove,
    async restore(clients: FlowClients) {
      // All the wallet clients of a flow have the same account.
      assertClientMaps(clients);
      const account = Object.values(clients.wallet)[0]?.account?.address;
      if (!account) {
        return;
      }
      const records = recordsOf(account);
      const flowIds = Object.keys(records.list()).filter(
        (flowId) => !running.has(flowId),
      );
      await Promise.all(
        flowIds.map(async function (flowId) {
          const release = await lock(flowId);
          if (!release) {
            return;
          }
          // The owner tab can change the record before it gives the flow back.
          const record = records.list()[flowId];
          if (!running.has(flowId) && record) {
            resumeRecord({ clients, flowId, record, records });
          }
          keepLock({ flowId, release });
        }),
      );
    },
    start<Type extends Definitions[number]["type"]>(
      type: Type,
      {
        chainId,
        clients,
        from,
        input,
        meta,
      }: StartParams<TypesOf<Extract<Definitions[number], { type: Type }>>>,
    ) {
      type Types = TypesOf<Extract<Definitions[number], { type: Type }>>;
      const definition = byType.get(type) as FlowDefinition<
        Types["input"],
        Types["results"]
      >;
      const flowId = crypto.randomUUID();
      const flow = engine.start(definition, {
        chainId,
        clients,
        flowId,
        from,
        input,
      });
      void lock(flowId).then(function (release) {
        if (release) {
          keepLock({ flowId, release });
        }
      });
      track({ flow: flow as unknown as EngineFlow, flowId, meta });
      return {
        flow: flow as RunningFlow<Types["input"], Types["results"]>,
        flowId,
      };
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return function () {
        listeners.delete(listener);
      };
    },
  };
};
