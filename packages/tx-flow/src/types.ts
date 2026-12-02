import type {
  Account,
  Address,
  Chain,
  Client,
  Hash,
  Hex,
  Transaction,
  TransactionReceipt,
  Transport,
} from "viem";

import type { FlowEmitter, FlowEvents } from "./events.ts";

export type WalletClient = Client<Transport, Chain, Account>;

// The clients of each chain of a flow, by chain id. The flow reads and tracks
// with the public clients, and signs with the wallet clients.
export type FlowClients = {
  public: Readonly<Record<number, Client>>;
  wallet: Readonly<Record<number, WalletClient>>;
};

type BaseContext<Input> = {
  account: Address;
  chainId: number;
  input: Input;
  publicClients: Readonly<Record<number, Client>>;
  receipts: Partial<Record<string, TransactionReceipt>>;
  retries: number;
  signatures: Partial<Record<string, Hex>>;
  visit: number;
  walletClient: WalletClient;
};

export type StepContext<Input> = BaseContext<Input> & {
  results: Readonly<Record<string, unknown>>;
};

type FlowContext<Input, Results> = BaseContext<Input> & {
  results: Partial<Results>;
};

type NextContext<Input, Results> = Pick<
  FlowContext<Input, Results>,
  "input" | "results" | "visit"
>;

type Next<Id, Input, Results, Outcome> =
  Id | ((ctx: NextContext<Input, Results>, outcome: Outcome) => Id | "done");

type TxStep<Id, Input, Results, Data> = {
  before?: (ctx: StepContext<Input>) => Data | Promise<Data>;
  chainId?: number | ((input: Input) => number);
  kind: "tx";
  next?: Next<Id, Input, Results, { data: Data; receipt?: TransactionReceipt }>;
  send: (ctx: FlowContext<Input, Results>, data: Data) => Promise<Hash>;
  skip?: (ctx: FlowContext<Input, Results>, data: Data) => boolean;
};

type SignStep<Id, Input, Results, Data> = {
  before?: (ctx: StepContext<Input>) => Data | Promise<Data>;
  chainId?: number | ((input: Input) => number);
  kind: "sign";
  next?: Next<Id, Input, Results, { data: Data; signature?: Hex }>;
  sign: (ctx: FlowContext<Input, Results>, data: Data) => Promise<Hex>;
  skip?: (ctx: FlowContext<Input, Results>, data: Data) => boolean;
};

type GateStep<Id, Input, Results, Data> = {
  before?: (ctx: StepContext<Input>) => Data | Promise<Data>;
  chainId?: number | ((input: Input) => number);
  kind: "gate";
  next?: Next<Id, Input, Results, { data: Data }>;
  skip?: (ctx: FlowContext<Input, Results>, data: Data) => boolean;
};

export type StepsConfig<Input, Results> = {
  [K in keyof Results]:
    | SignStep<keyof Results & string, Input, Results, Results[K]>
    | TxStep<keyof Results & string, Input, Results, Results[K]>
    | GateStep<keyof Results & string, Input, Results, Results[K]>;
};

export type FlowDefinition<Input, Results, Type extends string = string> = {
  initial: keyof Results & string;
  lostAfterMs: number;
  maxVisits: number;
  steps: StepsConfig<Input, Results>;
  type: Type;
  validate: (input: Input) => string | undefined;
};

type TxCall = { data: Hex; to: Address | null; value: bigint };

type ReplacementHistory = { hash: Hash; replacedAt: number }[];

export type TxStepState =
  | { status: "idle" }
  | { status: "preparing" }
  | { status: "signing" }
  | {
      call?: TxCall;
      hash: Hash;
      history: ReplacementHistory;
      nonce?: number;
      since: number;
      status: "pending";
    }
  | { hash: Hash; receipt: TransactionReceipt; status: "succeeded" }
  | { status: "skipped" }
  | { hash: Hash; receipt: TransactionReceipt; status: "reverted" }
  | { error: Error; status: "rejected" }
  | { error: Error; phase: "prepare" | "sign"; status: "failed" }
  | { hash: Hash; receipt: TransactionReceipt; status: "cancelled" }
  | {
      hash: Hash;
      receipt: TransactionReceipt;
      status: "replaced";
      transaction: Transaction;
    }
  | {
      call?: TxCall;
      error: Error;
      hash: Hash;
      nonce?: number;
      status: "lost";
    };

type SignStepState =
  | { status: "idle" }
  | { status: "preparing" }
  | { status: "signing" }
  | { signature: Hex; status: "signed" }
  | { status: "skipped" }
  | { error: Error; status: "rejected" }
  | { error: Error; phase: "prepare" | "sign"; status: "failed" };

type GateStepState =
  | { status: "idle" }
  | { status: "preparing" }
  | { since: number; status: "waiting" }
  | { status: "completed" }
  | { status: "skipped" }
  | { error: Error; phase: "prepare"; status: "failed" };

export type StepKind = "gate" | "sign" | "tx";

export type StepStateOf<Kind extends StepKind> = {
  gate: GateStepState;
  sign: SignStepState;
  tx: TxStepState;
}[Kind];

export type StepState = StepStateOf<StepKind>;

export type StepStatus = StepState["status"];

export type RetryMode = "none" | "recheck" | "resend";

type VisitOf<Id extends string, Kind extends StepKind> = {
  key: `${Id}#${number}`;
  kind: Kind;
  retries?: number;
  state: StepStateOf<Kind>;
  stepId: Id;
};

export type Visit<Id extends string = string> =
  VisitOf<Id, "gate"> | VisitOf<Id, "sign"> | VisitOf<Id, "tx">;

type FlowBase<Id extends string, Input, Results> = {
  account: Address;
  chainId: number;
  flowId: string;
  input: Input;
  path: Visit<Id>[];
  results: Partial<Results>;
  type: string;
};

export type FlowSnapshot<
  Id extends string = string,
  Input = unknown,
  Results = Record<string, unknown>,
> =
  | (FlowBase<Id, Input, Results> & {
      current: Visit<Id>["key"];
      status: "running";
    })
  | (FlowBase<Id, Input, Results> & {
      current: Visit<Id>["key"];
      // Set when the next step of a done step failed (`definition-failed`).
      error?: Error;
      retry: RetryMode;
      status: "paused";
    })
  | (FlowBase<Id, Input, Results> & {
      current: Visit<Id>["key"];
      status: "abandoned";
    })
  | (FlowBase<Id, Input, Results> & {
      current: Visit<Id>["key"];
      status: "waiting";
    })
  | (FlowBase<Id, Input, Results> & { status: "succeeded" });

type FlowStatus = FlowSnapshot["status"];

export type FlowSnapshotOf<D> =
  D extends FlowDefinition<infer Input, infer Results>
    ? FlowSnapshot<keyof Results & string, Input, Results>
    : never;

export type Change<Id extends string = string> =
  | {
      from: StepStatus;
      key: Visit<Id>["key"];
      kind: "step";
      stepId: Id;
      to: StepStatus;
    }
  | { from: FlowStatus; kind: "flow"; to: FlowStatus }
  | {
      key: Visit<Id>["key"];
      kind: "update";
      reason: "repriced" | "seen";
      stepId: Id;
    };

export type Command =
  { type: "abandon" } | { type: "continue" } | { type: "retry" };

type FlowSnapshotFor<Input, Results> = FlowSnapshot<
  keyof Results & string,
  Input,
  Results
>;

type ChangeEvent<Input, Results> = {
  change: [
    snapshot: FlowSnapshotFor<Input, Results>,
    change: Change<keyof Results & string>,
  ];
};

export type RunningFlowEvents<Input, Results> = string extends keyof Results
  ? Record<string, unknown[]> & ChangeEvent<Input, Results>
  : FlowEvents<Results> & ChangeEvent<Input, Results>;

export type RunningFlow<
  Input = unknown,
  Results = Record<string, unknown>,
> = FlowEmitter<RunningFlowEvents<Input, Results>> & {
  can: (command: Command) => boolean;
  getSnapshot: () => FlowSnapshotFor<Input, Results>;
  send: (command: Command) => boolean;
};

export type EngineFlow<
  Input = unknown,
  Results = Record<string, unknown>,
> = RunningFlow<Input, Results> & { dispose: () => void };

export type PlannedStep<Id extends string = string> = {
  stepId: Id;
  visit?: Visit<Id>;
};

type AnyContext = BaseContext<unknown> & {
  results: Readonly<Record<string, unknown>>;
};

type AnyNext =
  | string
  | ((
      ctx: NextContext<unknown, Record<string, unknown>>,
      outcome: unknown,
    ) => string);

type AnyStepBase = {
  before?: (ctx: AnyContext) => unknown;
  chainId?: number | ((input: unknown) => number);
  next?: AnyNext;
  skip?: (ctx: AnyContext, data: unknown) => boolean;
};

export type AnyStep =
  | (AnyStepBase & {
      kind: "tx";
      send: (ctx: AnyContext, data: unknown) => Promise<Hash>;
    })
  | (AnyStepBase & { kind: "gate" })
  | (AnyStepBase & {
      kind: "sign";
      sign: (ctx: AnyContext, data: unknown) => Promise<Hex>;
    });

export type AnyDefinition = {
  initial: string;
  lostAfterMs: number;
  maxVisits: number;
  steps: Record<string, AnyStep>;
  type: string;
  validate: (input: unknown) => string | undefined;
};
