import type { AnyDefinition, FlowDefinition } from "./types.ts";

export const loosen = <Input, Results>(
  definition: FlowDefinition<Input, Results>,
) => definition as unknown as AnyDefinition;
