# States of a flow

A flow has two levels of state:

- The **flow status** (`snapshot.status`): `running`, `paused`, `waiting`, `succeeded` or `abandoned`.
- The **step status** of each visit (`visit.state.status`). Only the current visit (`snapshot.current`) changes.

`src/reducer.ts` makes every change of a snapshot. It is a pure function `reduce({ definition, event, snapshot })`. An event that is not in the tables below returns the same snapshot, with no change. The listeners get each change, also the change of a resume (see "Resume").

## Flow status

```mermaid
stateDiagram-v2
    [*] --> running: start
    running --> paused: the step fails, or a step goes over maxVisits
    running --> paused: resume of a signing step
    running --> paused: next of a done step fails
    running --> waiting: the step is a gate
    running --> succeeded: the last step is done
    running --> abandoned: abandon (step idle or preparing)
    paused --> running: retry
    paused --> abandoned: abandon
    waiting --> running: continue
    waiting --> paused: continue, and the next step goes over maxVisits or fails
    waiting --> succeeded: continue (the gate is the last step)
    waiting --> abandoned: abandon
    succeeded --> [*]
    abandoned --> [*]
```

| From      | To          | Cause                                                                                                                                                                    |
| --------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `running` | `paused`    | The current step gets a failure status (see "Step status"). `retry` is set from it.                                                                                      |
| `running` | `paused`    | `next` goes to a step that has `maxVisits` visits. `retry` is `none`.                                                                                                    |
| `running` | `paused`    | A resume of a snapshot whose current step is `signing` (see "Resume"). `retry` is `resend`.                                                                              |
| `running` | `paused`    | A step is done, and its function `next` throws or returns an id that is not a step. `retry` is `none`, and the snapshot has the error (see "When the definition fails"). |
| `running` | `waiting`   | The current step is a gate, and its `skip` is not `true`.                                                                                                                |
| `running` | `succeeded` | A step is done, and it has no `next`, or `next` returns `"done"`.                                                                                                        |
| `running` | `abandoned` | Command `abandon`, when the current step is `idle` or `preparing`.                                                                                                       |
| `paused`  | `running`   | Command `retry`, when `retry` is not `none`.                                                                                                                             |
| `paused`  | `abandoned` | Command `abandon`.                                                                                                                                                       |
| `waiting` | `running`   | Command `continue`. The gate becomes `completed`, and the flow goes to the next step.                                                                                    |
| `waiting` | `paused`    | Command `continue`, when the next step of the gate has `maxVisits` visits. `retry` is `none`.                                                                            |
| `waiting` | `succeeded` | Command `continue`, when the gate has no `next`, or `next` returns `"done"`.                                                                                             |
| `waiting` | `abandoned` | Command `abandon`.                                                                                                                                                       |

`succeeded` and `abandoned` are final. No event changes them.

`retry` of a paused flow:

| `retry`   | Set by the step status                                    | The step goes to                                                       |
| --------- | --------------------------------------------------------- | ---------------------------------------------------------------------- |
| `resend`  | `failed`, `rejected`, `reverted`, `cancelled`, `replaced` | `idle`. `visit.retries` increases by 1.                                |
| `recheck` | `lost`                                                    | `pending`, with the same hash. `history` is empty, and `since` is now. |
| `none`    | the visit over `maxVisits`                                | No retry. Only `abandon`.                                              |

### When the definition fails

A function `next` can throw or return an id that is not a step. Then the step stays done, with its receipt or signature, and the flow pauses with `retry: "none"`. The snapshot has `error`, a `FlowError` with the code `definition-failed`. A retry cannot help, so only `abandon` is possible. The flow and its saved copy stay, so an included transaction is not lost. This also happens on `continue` at a gate, so `waiting` can go to `paused`.

A defect of the engine (a status that the kind of the step cannot have) emits `unexpected-error`. Then the engine disposes the flow, and the store removes it.

## Step status

```mermaid
stateDiagram-v2
    [*] --> idle
    [*] --> failed: next goes over maxVisits (phase prepare, retry none)
    idle --> preparing: step.start

    preparing --> skipped: skip is true (all kinds)
    preparing --> signing: tx.prepared (tx, sign)
    preparing --> waiting: gate.reached (gate)
    preparing --> failed: a hook throws, wrong chain or account, or a read fails (phase prepare)

    signing --> pending: tx.signed (tx)
    signing --> signed: sign.signed (sign)
    signing --> rejected: the user rejects
    signing --> failed: the wallet fails, or no hash or signature (phase sign)

    pending --> pending: seen, repriced
    pending --> succeeded: included
    pending --> reverted: included, reverted
    pending --> cancelled: tx.cancelled
    pending --> replaced: tx.replaced
    pending --> lost: no receipt after lostAfterMs

    waiting --> completed: continue

    failed --> idle: retry (resend)
    rejected --> idle: retry (resend)
    reverted --> idle: retry (resend)
    cancelled --> idle: retry (resend)
    replaced --> idle: retry (resend)
    lost --> pending: retry (recheck)

    skipped --> [*]
    signed --> [*]
    succeeded --> [*]
    completed --> [*]
```

| Group   | Statuses                                                          | Flow status              |
| ------- | ----------------------------------------------------------------- | ------------------------ |
| Active  | `idle`, `preparing`, `signing`, `pending`                         | `running`                |
| Done    | `succeeded`, `skipped`, `signed`, `completed`                     | The flow goes to `next`. |
| Failure | `failed`, `rejected`, `reverted`, `cancelled`, `replaced`, `lost` | `paused`                 |
| Gate    | `waiting`                                                         | `waiting`                |

Each visit has the `kind` of its step. The statuses of each step kind:

| Kind   | Possible statuses                                                                                                                    |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `tx`   | `idle`, `preparing`, `signing`, `pending`, `succeeded`, `skipped`, `failed`, `rejected`, `reverted`, `cancelled`, `replaced`, `lost` |
| `sign` | `idle`, `preparing`, `signing`, `signed`, `skipped`, `failed`, `rejected`                                                            |
| `gate` | `idle`, `preparing`, `waiting`, `completed`, `skipped`, `failed`                                                                     |

The types enforce this list: `Visit` is a union by `kind`, with `TxStepState`, `SignStepState` or `GateStepState`. So a gate visit with the status `pending` is a compile error. In the reducer, `withVisitState` is the only way to change the state of a visit, and it throws for a status that the kind cannot have.

### Resume

A resume (the `restore` of the store) checks a saved snapshot in this order, and stops at the first problem:

1. The snapshot `type` is the `type` of the definition (`FlowError` `invalid-snapshot`).
2. The clients fit the flow, with the same rules as `start`: each chain that the flow uses has a public client, the chain of the flow and each chain where a tx or sign step sends have a wallet client, and each client is on the chain of its key.
3. The account of the wallet clients is the account of the snapshot.
4. Each visit is a visit of a step of the definition (`FlowError` `invalid-snapshot`).
5. The snapshot is one that the engine can make (`FlowError` `invalid-snapshot`, message `The snapshot is not valid: ...`):
   - The key of each visit is `<stepId>#<n>`, where `n` is the number of earlier visits of that step. So the keys are unique.
   - The `kind` of each visit is the kind of its step, and that kind can have the status of the visit.
   - The state has all its fields, for example a `hash` for `pending`, a `receipt` for `succeeded`, and an `error` for a failure.
   - Each visit before the current one is done (`succeeded`, `skipped`, `signed` or `completed`).
   - Each visit can follow the one before it: the step before has a `next`, and a static `next` is the step of the visit. A function `next` is not called, so the engine does not check it.
   - A step has at most `maxVisits` visits, plus the visit over the limit. Only that visit pauses with `retry: "none"`, and it must be the current visit. So a changed `retry` cannot run that step again.
   - The current visit (`current`) is the last visit, and its status matches the flow status (see the next table).
6. `validate` accepts the input (`FlowValidationError`).

The current step status that each flow status needs:

| Flow status | Current step status                                                                                                                                                           |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `running`   | Active: `idle`, `preparing`, `signing` or `pending`.                                                                                                                          |
| `paused`    | A failure status whose retry mode is `retry` (see the `retry` table). With `retry: "none"`, the visit over the limit, or a done step with the `error` of a failed definition. |
| `waiting`   | `waiting`.                                                                                                                                                                    |
| `abandoned` | `idle`, `preparing`, `waiting` or a failure status.                                                                                                                           |
| `succeeded` | No current step. All visits are done, and the last step has no static `next`.                                                                                                 |

For example, these snapshots are refused, because a retry or a resume would send a transaction again:

- `paused` with `retry: "resend"` and a `pending` step: the first transaction can still be included in a block.
- A second visit of a step that has no `next`.
- The visit over `maxVisits` with `retry: "resend"`.

Then the engine sends the internal event `flow.resumed`, after the resume returns and before the first step runs, so the listeners that the store adds get its changes. `reduce` changes the current step of a `running` snapshot:

| Saved status | Becomes                                                    | Reason                                                           |
| ------------ | ---------------------------------------------------------- | ---------------------------------------------------------------- |
| `preparing`  | `idle`                                                     | The hooks run again.                                             |
| `signing`    | `failed` (phase `sign`, code `interrupted`), flow `paused` | The wallet request can still be open, so it does not open again. |

The other statuses stay. A `pending` step continues to track its hash.

**Risk after a reload during `signing`:** the engine has no hash, so it cannot know whether the user confirmed the request in the wallet. A `retry` sends the step again, and if the user confirmed the first request, that is a second transaction. The `interrupted` error tells the user to check the wallet before a retry.

## Changes that are not possible

- `succeeded` or `abandoned` to any status.
- `paused` to `succeeded` or `waiting`. A paused flow must `retry` first.
- `running` to `abandoned` when the current step is `signing` or `pending`. The wallet or the chain has the transaction, so the flow must finish or fail first. A reload during `signing` is the exception: the step becomes `failed`, and `abandon` is possible (see "Resume").
- A done status (`succeeded`, `skipped`, `signed`, `completed`) to any other status.
- An active or failure status that goes back, except through `retry` (see the `retry` table) or a resume (`preparing` to `idle`, `signing` to `failed`).
- A change to a visit that is not the current one. A step event for another key is ignored, and visit keys are unique.
- A step event when the flow is not `running`. For example, a late receipt after `abandon` changes nothing.

## What consumers can do

- A consumer cannot send step events. `reduce` and the event types are not exported. The engine sends them.
- A saved snapshot must pass the checks of "Resume" to resume. The store deletes a saved flow that is settled, has no definition, or that the resume refuses with `invalid-snapshot`. It keeps a saved flow that the resume refuses for another reason, for example with no public client for its chain, because its transaction can still be pending.
- A consumer has three commands: `send({ type: "retry" | "continue" | "abandon" })`. A command that is not possible in the current status changes nothing, and `send` returns `false`. `flow.can(command)` tells before. After `remove`, `can` and `send` refuse every command.
