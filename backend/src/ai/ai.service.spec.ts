import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { extractJsonObject } from "./ai.service";

describe("AI response JSON extraction", () => {
  it("extracts a response after unmatched closing braces in provider text", () => {
    assert.deepEqual(
      extractJsonObject('Unexpected } before the result: {"reply":"ok"}'),
      { reply: "ok" },
    );
  });
});
