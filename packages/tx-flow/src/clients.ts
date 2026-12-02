import type { FlowClients } from "./types.ts";

export const assertClientMaps = function (clients: FlowClients) {
  if (!clients?.public || !clients?.wallet) {
    throw new Error("clients needs a public and a wallet object, by chain id");
  }
};
