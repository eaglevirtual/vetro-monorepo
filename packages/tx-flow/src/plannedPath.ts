import { loosen } from "./loosen.ts";
import type { FlowDefinition, FlowSnapshot, PlannedStep } from "./types.ts";

export const plannedPath = function <Input, Results>(
  definition: FlowDefinition<Input, Results>,
  snapshot: FlowSnapshot,
) {
  const { steps } = loosen(definition);
  const planned: PlannedStep[] = snapshot.path.map((visit) => ({
    stepId: visit.stepId,
    visit,
  }));
  const seen = new Set(planned.map((step) => step.stepId));
  let next =
    snapshot.status === "succeeded"
      ? undefined
      : steps[planned.at(-1)!.stepId]!.next;
  while (typeof next === "string" && !seen.has(next)) {
    seen.add(next);
    planned.push({ stepId: next });
    next = steps[next]!.next;
  }
  return planned as PlannedStep<keyof Results & string>[];
};
