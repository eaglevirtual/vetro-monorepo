import { keccak256, toBytes } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";

describe("hash-terms", function () {
  afterEach(function () {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it("excludes text following the end marker in the same text node", async function () {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            "<h1>Terms of Use</h1><p>Terms text</p><p>— END OF TERMS OF USE — extra text</p>",
          ),
        ),
    );
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await import("../scripts/hash-terms.ts");

    expect(log).toHaveBeenCalledExactlyOnceWith(
      keccak256(toBytes("Terms of Use\nTerms text\n— END OF TERMS OF USE —\n")),
    );
  });

  it("treats HTML source whitespace as spaces, not block breaks", async function () {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            "<h1>Terms of Use</h1>\n<p>Terms \n  with <strong>inline\ntext</strong><br>next line</p>\n<p>— END OF TERMS OF USE —</p>",
          ),
        ),
    );
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await import("../scripts/hash-terms.ts");

    expect(log).toHaveBeenCalledExactlyOnceWith(
      keccak256(
        toBytes(
          "Terms of Use\nTerms with inline text\nnext line\n— END OF TERMS OF USE —\n",
        ),
      ),
    );
  });
});
