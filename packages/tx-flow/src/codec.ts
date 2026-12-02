import type { FlowSnapshot } from "./types.ts";

const isTagged = (
  value: unknown,
  tag: string,
): value is Record<string, string> =>
  typeof value === "object" && value !== null && tag in value;

export const serialize = (data: unknown) =>
  JSON.stringify(data, (_key, value: unknown) =>
    typeof value === "bigint"
      ? { $bigint: value.toString() }
      : value instanceof Error
        ? {
            $error: value.message,
            name: value.name,
            ...("code" in value ? { code: value.code } : {}),
          }
        : value,
  );

export const deserialize = <T = FlowSnapshot>(text: string): T =>
  JSON.parse(text, function (_key, value: unknown) {
    if (isTagged(value, "$bigint")) {
      return BigInt(value.$bigint!);
    }
    if (isTagged(value, "$error")) {
      const { $error, ...fields } = value;
      return Object.assign(new Error($error), fields);
    }
    return value;
  });
