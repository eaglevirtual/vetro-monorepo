import { EventEmitter } from "events";
import {
  type Client,
  type Hex,
  isAddressEqual,
  type TransactionReceipt,
} from "viem";
import { getAddresses, getChainId, switchChain } from "viem/actions";

import { assertClientMaps } from "./clients.ts";
import { FlowError, FlowValidationError } from "./errors.ts";
import { toEvents } from "./events.ts";
import { loosen } from "./loosen.ts";
import {
  assertSnapshot,
  canAbandon,
  canContinue,
  canRetry,
  currentVisit,
  type FlowEvent,
  reduce,
  visitNumber,
} from "./reducer.ts";
import { createTransactionReader } from "./sent.ts";
import { isUserRejection, trackTransaction } from "./track.ts";
import type {
  AnyDefinition,
  AnyStep,
  Change,
  EngineFlow,
  FlowClients,
  FlowDefinition,
  FlowSnapshot,
  StepState,
  WalletClient,
} from "./types.ts";

type StepClients = { publicClient: Client; walletClient: WalletClient };

const getStepChainId = function ({
  definition,
  snapshot,
  stepId,
}: {
  definition: AnyDefinition;
  snapshot: Pick<FlowSnapshot, "chainId" | "input">;
  stepId: string;
}) {
  const chainId = definition.steps[stepId]?.chainId;
  return chainId === undefined
    ? snapshot.chainId
    : typeof chainId === "function"
      ? chainId(snapshot.input)
      : chainId;
};

const updateReasons = {
  "tx.repriced": "repriced",
  "tx.seen": "seen",
} as const;

const toError = (error: unknown) =>
  error instanceof Error ? error : new Error(String(error));

const getReceipts = function (snapshot: FlowSnapshot) {
  const receipts: Partial<Record<string, TransactionReceipt>> = {};
  for (const visit of snapshot.path) {
    if (visit.state.status === "succeeded") {
      receipts[visit.stepId] = visit.state.receipt;
    }
  }
  return receipts;
};

const getSignatures = function (snapshot: FlowSnapshot) {
  const signatures: Partial<Record<string, Hex>> = {};
  for (const visit of snapshot.path) {
    if (visit.state.status === "signed") {
      signatures[visit.stepId] = visit.state.signature;
    }
  }
  return signatures;
};

const getChanges = function ({
  event,
  next,
  previous,
}: {
  event: FlowEvent;
  next: FlowSnapshot;
  previous: FlowSnapshot;
}) {
  const changes: Change[] = [];
  next.path.forEach(function (visit, index) {
    const before = previous.path[index];
    const from = before?.key === visit.key ? before.state.status : "idle";
    if (from !== visit.state.status) {
      changes.push({
        from,
        key: visit.key,
        kind: "step",
        stepId: visit.stepId,
        to: visit.state.status,
      });
    }
  });
  if (changes.length === 0 && event.type in updateReasons && "key" in event) {
    const visit = next.path.find((v) => v.key === event.key)!;
    changes.push({
      key: visit.key,
      kind: "update",
      reason: updateReasons[event.type as keyof typeof updateReasons],
      stepId: visit.stepId,
    });
  }
  if (previous.status !== next.status) {
    changes.push({ from: previous.status, kind: "flow", to: next.status });
  }
  return changes;
};

const run = function ({
  definition,
  flowClients,
  initial,
  resumed = false,
}: {
  definition: AnyDefinition;
  flowClients: FlowClients;
  initial: FlowSnapshot;
  resumed?: boolean;
}): EngineFlow {
  let snapshot = initial;
  let disposed = false;
  let activeKey: string | undefined;
  let effect: AbortController | undefined;
  const emitter = new EventEmitter();
  const guards = new WeakMap<object, (...args: unknown[]) => void>();
  const queue: { change: Change; snapshot: FlowSnapshot }[] = [];
  let notifying = false;

  const stopEffect = function () {
    effect?.abort();
    effect = undefined;
    activeKey = undefined;
  };

  const dispose = function () {
    if (disposed) {
      return;
    }
    disposed = true;
    stopEffect();
    emitter.emit("flow-disposed");
  };

  const currentStepId = (key: string) => key.split("#")[0]!;

  const chainOf = (stepId: string) =>
    getStepChainId({ definition, snapshot, stepId });

  const publicClients = flowClients.public;

  const publicClientFor = (chainId: number) => publicClients[chainId]!;

  const walletClientFor = (chainId: number) =>
    flowClients.wallet[chainId] ?? flowClients.wallet[snapshot.chainId]!;

  const context = (key: string, clients: StepClients) => ({
    account: snapshot.account,
    chainId: chainOf(currentStepId(key)),
    input: snapshot.input,
    publicClients,
    receipts: getReceipts(snapshot),
    results: snapshot.results,
    retries: snapshot.path.find((visit) => visit.key === key)?.retries ?? 0,
    signatures: getSignatures(snapshot),
    visit: visitNumber(key),
    walletClient: clients.walletClient,
  });

  const clientsFor = async function ({
    stepId,
    withWallet,
  }: {
    stepId: string;
    withWallet: boolean;
  }): Promise<StepClients> {
    const chainId = chainOf(stepId);
    return {
      publicClient: publicClientFor(chainId),
      walletClient: walletClientFor(withWallet ? chainId : snapshot.chainId),
    };
  };

  const notify = function (changes: Change[]) {
    queue.push(...changes.map((change) => ({ change, snapshot })));
    if (notifying) {
      return;
    }
    notifying = true;
    for (let item = queue.shift(); item; item = queue.shift()) {
      emitter.emit("change", item.snapshot, item.change);
      for (const [name, ...args] of toEvents(item.snapshot, item.change)) {
        emitter.emit(name, ...args);
      }
    }
    notifying = false;
  };

  const prepare = async function ({
    emit,
    key,
    signal,
    step,
  }: {
    emit: (event: FlowEvent) => boolean;
    key: string;
    signal: AbortSignal;
    step: AnyStep;
  }) {
    try {
      const stepId = currentStepId(key);
      const clients = await clientsFor({
        stepId,
        withWallet: step.kind !== "gate",
      });
      const data = await step.before?.(context(key, clients));
      if (signal.aborted) {
        return;
      }
      if (step.skip?.(context(key, clients), data)) {
        emit({ data, key, type: "tx.skipped" });
        return;
      }
      if (step.kind === "gate") {
        emit({ data, key, now: Date.now(), type: "gate.reached" });
        return;
      }
      const stepChainId = chainOf(stepId);
      const walletChainId = await getChainId(clients.walletClient);
      if (signal.aborted) {
        return;
      }
      if (walletChainId !== stepChainId) {
        await switchChain(clients.walletClient, { id: stepChainId }).catch(
          () => undefined,
        );
      }
      const [chainId, [address]] = await Promise.all([
        getChainId(clients.walletClient),
        getAddresses(clients.walletClient),
      ]);
      if (chainId !== stepChainId) {
        throw new FlowError({
          code: "wrong-chain",
          message: `The wallet is on chain ${chainId}, but the step needs chain ${stepChainId}`,
        });
      }
      if (!address || !isAddressEqual(address, snapshot.account)) {
        throw new FlowError({
          code: "wrong-account",
          message: `The wallet account is not ${snapshot.account}, the account of the flow`,
        });
      }
      emit({ data, key, type: "tx.prepared" });
    } catch (error) {
      emit({
        error: toError(error),
        key,
        phase: "prepare",
        type: "tx.failed",
      });
    }
  };

  const sign = function ({
    emit,
    key,
    signal,
    step,
    stepId,
  }: {
    emit: (event: FlowEvent) => boolean;
    key: string;
    signal: AbortSignal;
    step: AnyStep;
    stepId: string;
  }) {
    const fail = function (error: unknown) {
      emit(
        isUserRejection(error)
          ? { error: toError(error), key, type: "tx.rejected" }
          : { error: toError(error), key, phase: "sign", type: "tx.failed" },
      );
    };
    if (step.kind === "gate") {
      return;
    }
    const clients = clientsFor({ stepId, withWallet: true });
    if (step.kind === "sign") {
      clients
        .then(async function (resolved) {
          if (signal.aborted) {
            return;
          }
          const signature = await step.sign(
            context(key, resolved),
            snapshot.results[stepId],
          );
          if (!signature) {
            throw new FlowError({
              code: "empty-result",
              message: "The sign function returned no signature",
            });
          }
          emit({ key, signature, type: "sign.signed" });
        })
        .catch(fail);
      return;
    }
    clients
      .then(async function (resolved) {
        if (signal.aborted) {
          return;
        }
        const hash = await step.send(
          context(key, resolved),
          snapshot.results[stepId],
        );
        if (!hash) {
          throw new FlowError({
            code: "empty-result",
            message: "The send function returned no hash",
          });
        }
        emit({
          hash,
          key,
          now: Date.now(),
          type: "tx.signed",
        });
      })
      .catch(fail);
  };

  const watch = function ({
    emit,
    key,
    signal,
    state,
  }: {
    emit: (event: FlowEvent) => boolean;
    key: string;
    signal: AbortSignal;
    state: Extract<StepState, { status: "pending" }>;
  }) {
    const chainId = chainOf(currentStepId(key));
    const trackingClient = publicClientFor(chainId);
    void trackTransaction({
      account: snapshot.account,
      lostAfterMs: definition.lostAfterMs,
      onEvent(event) {
        switch (event.type) {
          case "seen":
            emit({
              call: event.call,
              key,
              nonce: event.nonce,
              type: "tx.seen",
            });
            return;
          case "repriced":
            emit({
              hash: event.hash,
              key,
              now: Date.now(),
              type: "tx.repriced",
            });
            return;
          case "included":
            emit({ key, receipt: event.receipt, type: "tx.included" });
            return;
          case "cancelled":
            emit({ key, receipt: event.receipt, type: "tx.cancelled" });
            return;
          case "replaced":
            emit({
              key,
              receipt: event.receipt,
              transaction: event.transaction,
              type: "tx.replaced",
            });
            return;
          case "lost":
            emit({ error: event.error, key, type: "tx.lost" });
        }
      },
      publicClient: trackingClient,
      readTransaction: createTransactionReader({
        account: snapshot.account,
        walletClient: walletClientFor(chainId),
      }),
      signal,
      state,
    });
  };

  const drive = function (dispatch: (event: FlowEvent) => boolean) {
    if (disposed) {
      return;
    }
    if (snapshot.status !== "running") {
      stopEffect();
      return;
    }
    const { key, state, stepId } = currentVisit(snapshot);
    const effectKey = `${key}:${state.status}`;
    if (effectKey === activeKey) {
      return;
    }
    stopEffect();
    activeKey = effectKey;
    effect = new AbortController();
    const { signal } = effect;
    const emit = (event: FlowEvent) => !signal.aborted && dispatch(event);
    const step = definition.steps[stepId]!;

    if (state.status === "idle") {
      queueMicrotask(() => emit({ key, type: "step.start" }));
      return;
    }
    switch (state.status) {
      case "preparing":
        prepare({ emit, key, signal, step });
        return;
      case "signing":
        sign({ emit, key, signal, step, stepId });
        return;
      case "pending":
        watch({ emit, key, signal, state });
        return;
    }
  };

  const dispatch = function (event: FlowEvent) {
    if (disposed) {
      return false;
    }
    const previous = snapshot;
    try {
      snapshot = reduce({ definition, event, snapshot });
    } catch (error) {
      emitter.emit("unexpected-error", toError(error));
      dispose();
      return false;
    }
    if (snapshot === previous) {
      return false;
    }
    notify(getChanges({ event, next: snapshot, previous }));
    drive(dispatch);
    return true;
  };

  // The first change runs after start or resume returns, so the listeners that
  // the caller adds also get the change of a resume.
  queueMicrotask(function () {
    if (resumed) {
      dispatch({ type: "flow.resumed" });
    }
    drive(dispatch);
  });

  // A listener that throws must not stop the other listeners or the engine, so
  // each one runs in a guard that throws its error later.
  const guarded = function (listener: object) {
    let guard = guards.get(listener);
    if (!guard) {
      guard = function (...args: unknown[]) {
        try {
          (listener as (...values: unknown[]) => void)(...args);
        } catch (error) {
          queueMicrotask(function () {
            throw error;
          });
        }
      };
      guards.set(listener, guard);
    }
    return guard;
  };

  const flow: EngineFlow = {
    can: (command) =>
      !disposed &&
      (command.type === "retry"
        ? canRetry(snapshot)
        : command.type === "continue"
          ? canContinue(snapshot)
          : canAbandon(snapshot)),
    dispose,
    getSnapshot: () => snapshot,
    off(event, listener) {
      const guard = guards.get(listener);
      if (guard) {
        emitter.off(event, guard);
      }
      return flow;
    },
    on(event, listener) {
      const guard = guarded(listener);
      emitter.on(event, guard);
      // A listener that comes after dispose still learns that the flow is
      // disposed, because flow-disposed is emitted one time only.
      if (disposed && event === "flow-disposed") {
        queueMicrotask(function () {
          if (emitter.listeners(event).includes(guard)) {
            guard();
          }
        });
      }
      return flow;
    },
    send: (command) =>
      dispatch(
        command.type === "retry"
          ? { now: Date.now(), type: "flow.retry" }
          : command.type === "continue"
            ? { type: "flow.continue" }
            : { type: "flow.abandon" },
      ),
  };
  return flow;
};

const sends = (step: AnyStep) => step.kind !== "gate";

// The default chain of a new flow: the chain of its wallet client, or the
// chainId of start when the flow has wallet clients for more than one chain.
const getDefaultChainId = function ({
  chainId,
  clients,
}: {
  chainId: number | undefined;
  clients: FlowClients;
}) {
  if (chainId !== undefined) {
    return chainId;
  }
  const chainIds = Object.keys(clients.wallet).map(Number);
  if (chainIds.length !== 1) {
    throw new Error(
      `The flow needs a chainId, because clients.wallet has ${chainIds.length} clients`,
    );
  }
  return chainIds[0]!;
};

const assertChainClients = function ({
  clients,
  definition,
  snapshot,
}: {
  clients: FlowClients;
  definition: AnyDefinition;
  snapshot: Pick<FlowSnapshot, "chainId" | "input">;
}) {
  const wallets = Object.entries(clients.wallet);
  for (const [id, client] of wallets) {
    if (!client?.account) {
      throw new Error(`The wallet client of chain ${id} has no account`);
    }
    if (client.chain?.id !== Number(id)) {
      throw new Error(
        `The wallet client of chain ${id} is on chain ${client.chain?.id}`,
      );
    }
    if (
      !isAddressEqual(client.account.address, wallets[0]![1].account.address)
    ) {
      throw new Error("The wallet clients have different accounts");
    }
  }
  for (const [id, client] of Object.entries(clients.public)) {
    if (client?.chain && client.chain.id !== Number(id)) {
      throw new Error(
        `The public client of chain ${id} is on chain ${client.chain.id}`,
      );
    }
  }
  if (!clients.wallet[snapshot.chainId]) {
    throw new Error(
      `The flow is on chain ${snapshot.chainId}, but clients.wallet has no client for it`,
    );
  }
  for (const [stepId, step] of Object.entries(definition.steps)) {
    const id = getStepChainId({ definition, snapshot, stepId });
    if (!clients.public[id]) {
      throw new Error(
        `The flow uses chain ${id}, but clients.public has no client for it`,
      );
    }
    if (sends(step) && !clients.wallet[id]) {
      throw new Error(
        `The step "${stepId}" sends on chain ${id}, but clients.wallet has no client for it`,
      );
    }
  }
  if (!clients.public[snapshot.chainId]) {
    throw new Error(
      `The flow uses chain ${snapshot.chainId}, but clients.public has no client for it`,
    );
  }
};

export const engine = {
  resume<Input, Results>(
    definition: FlowDefinition<Input, Results>,
    { clients, snapshot }: { clients: FlowClients; snapshot: FlowSnapshot },
  ) {
    if (snapshot.type !== definition.type) {
      throw new FlowError({
        code: "invalid-snapshot",
        message: `The snapshot is of flow "${snapshot.type}", not "${definition.type}"`,
      });
    }
    assertClientMaps(clients);
    assertChainClients({ clients, definition: loosen(definition), snapshot });
    const walletClient = clients.wallet[snapshot.chainId]!;
    if (!isAddressEqual(walletClient.account.address, snapshot.account)) {
      throw new Error(
        `The wallet client account is not ${snapshot.account}, the account of the snapshot`,
      );
    }
    const unknownVisit = snapshot.path.find(
      (visit) => !Object.hasOwn(definition.steps, visit.stepId),
    );
    if (unknownVisit) {
      throw new FlowError({
        code: "invalid-snapshot",
        message: `The snapshot has the step "${unknownVisit.stepId}", which is not a step of flow "${definition.type}"`,
      });
    }
    assertSnapshot({ definition: loosen(definition), snapshot });
    const reason = definition.validate(snapshot.input as Input);
    if (reason !== undefined) {
      throw new FlowValidationError(reason);
    }
    return run({
      definition: loosen(definition),
      flowClients: clients,
      initial: snapshot,
      resumed: true,
    }) as unknown as EngineFlow<Input, Results>;
  },
  start<Input, Results>(
    definition: FlowDefinition<Input, Results>,
    {
      chainId,
      clients,
      flowId,
      from = definition.initial,
      input,
    }: {
      chainId?: number;
      clients: FlowClients;
      flowId: string;
      from?: keyof Results & string;
      input: Input;
    },
  ) {
    const reason = definition.validate(input);
    if (reason !== undefined) {
      throw new FlowValidationError(reason);
    }
    if (!Object.hasOwn(definition.steps, from)) {
      throw new Error(`Flow "${definition.type}" has no step "${from}"`);
    }
    assertClientMaps(clients);
    const defaultChainId = getDefaultChainId({ chainId, clients });
    assertChainClients({
      clients,
      definition: loosen(definition),
      snapshot: { chainId: defaultChainId, input },
    });
    const walletClient = clients.wallet[defaultChainId]!;
    const current = `${from}#0` as const;
    return run({
      definition: loosen(definition),
      flowClients: clients,
      initial: {
        account: walletClient.account.address,
        chainId: defaultChainId,
        current,
        flowId,
        input,
        path: [
          {
            key: current,
            kind: loosen(definition).steps[from]!.kind,
            state: { status: "idle" },
            stepId: from,
          },
        ],
        results: {},
        status: "running",
        type: definition.type,
      },
    }) as unknown as EngineFlow<Input, Results>;
  },
};
