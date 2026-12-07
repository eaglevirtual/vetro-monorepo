import type { FlowDefinition, StepsConfig } from "./types.ts";

const defaultMaxVisits = 50;
const defaultLostAfterMs = 180_000;

const findUnreachable = function ({
  initial,
  steps,
}: {
  initial: string;
  steps: Record<string, { next?: unknown }>;
}) {
  const reached = new Set<string>();
  let id: string | undefined = initial;
  while (id !== undefined && !reached.has(id)) {
    reached.add(id);
    const next: unknown = steps[id]?.next;
    id = typeof next === "string" ? next : undefined;
  }
  return Object.keys(steps).find((stepId) => !reached.has(stepId));
};

export const defineFlow = function <
  Input,
  Results,
  const Type extends string,
>(config: {
  initial: NoInfer<keyof Results & string>;
  lostAfterMs?: number;
  maxVisits?: number;
  steps: StepsConfig<Input, Results>;
  type: Type;
  validate: (input: Input) => string | undefined;
}): FlowDefinition<Input, Results, Type> {
  const steps: Record<string, { next?: unknown }> = config.steps;
  const ids = Object.keys(steps);
  if (ids.length === 0) {
    throw new Error(`Flow "${config.type}" has no steps`);
  }
  if (!ids.includes(config.initial)) {
    throw new Error(
      `Flow "${config.type}" has an initial step "${config.initial}" that does not exist`,
    );
  }
  for (const id of ids) {
    if (id.includes("#") || id === "done") {
      throw new Error(`Flow "${config.type}" has an invalid step id "${id}"`);
    }
    const next = steps[id]!.next;
    if (typeof next === "string" && !ids.includes(next)) {
      throw new Error(
        `Step "${id}" of flow "${config.type}" goes to "${next}", which does not exist`,
      );
    }
  }
  const maxVisits = config.maxVisits ?? defaultMaxVisits;
  if (!Number.isInteger(maxVisits) || maxVisits < 1) {
    throw new Error(`Flow "${config.type}" needs a maxVisits of 1 or more`);
  }
  const hasFunctionNext = ids.some(
    (id) => typeof steps[id]!.next === "function",
  );
  const unreachable = hasFunctionNext
    ? undefined
    : findUnreachable({ initial: config.initial, steps });
  if (unreachable !== undefined) {
    throw new Error(
      `Step "${unreachable}" of flow "${config.type}" cannot be reached`,
    );
  }
  return {
    ...config,
    lostAfterMs: config.lostAfterMs ?? defaultLostAfterMs,
    maxVisits,
  };
};
