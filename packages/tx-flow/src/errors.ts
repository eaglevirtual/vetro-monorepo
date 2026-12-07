export class FlowValidationError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "FlowValidationError";
  }
}

export class MaxVisitsError extends Error {
  readonly maxVisits: number;
  readonly stepId: string;

  constructor({ maxVisits, stepId }: { maxVisits: number; stepId: string }) {
    super(`Step "${stepId}" reached the limit of ${maxVisits} visits`);
    this.maxVisits = maxVisits;
    this.name = "MaxVisitsError";
    this.stepId = stepId;
  }
}

type FlowErrorCode =
  | "definition-failed"
  | "empty-result"
  | "interrupted"
  | "invalid-snapshot"
  | "receipt-timeout"
  | "wrong-account"
  | "wrong-chain";

export class FlowError extends Error {
  readonly code: FlowErrorCode;

  constructor({ code, message }: { code: FlowErrorCode; message: string }) {
    super(message);
    this.code = code;
    this.name = "FlowError";
  }
}

export class FlowPausedError extends Error {
  readonly flowId: string;
  readonly status: string;
  readonly stepId: string;

  constructor({
    cause,
    flowId,
    status,
    stepId,
  }: {
    cause?: Error;
    flowId: string;
    status: string;
    stepId: string;
  }) {
    super(`Step "${stepId}" of flow ${flowId} paused with status ${status}`, {
      cause,
    });
    this.flowId = flowId;
    this.name = "FlowPausedError";
    this.status = status;
    this.stepId = stepId;
  }
}

export class FlowDisposedError extends Error {
  readonly flowId: string;

  constructor({ flowId }: { flowId: string }) {
    super(`Flow ${flowId} was disposed`);
    this.flowId = flowId;
    this.name = "FlowDisposedError";
  }
}

export class FlowAbandonedError extends Error {
  readonly flowId: string;

  constructor({ flowId }: { flowId: string }) {
    super(`Flow ${flowId} was abandoned`);
    this.flowId = flowId;
    this.name = "FlowAbandonedError";
  }
}
