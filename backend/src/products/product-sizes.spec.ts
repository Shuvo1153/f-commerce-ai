import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { parseSizeInventory } from "./product-sizes";

describe("product size inventory", () => {
  it("accepts unique supported sizes with separate stock", () => {
    assert.deepEqual(parseSizeInventory([
      { size: "S", stockQuantity: "4" },
      { size: "M", stockQuantity: "2" },
    ], "LETTER"), [
      { size: "S", stockQuantity: 4 },
      { size: "M", stockQuantity: 2 },
    ]);
    assert.deepEqual(parseSizeInventory([
      { size: "36", stockQuantity: 2 },
      { size: "42", stockQuantity: 2 },
    ], "NUMERIC").map(({ size }) => size), ["36", "42"]);
  });

  it("rejects duplicate, unsupported, or invalid stock entries", () => {
    assert.throws(() => parseSizeInventory([{ size: "S", stockQuantity: 1 }, { size: "S", stockQuantity: 2 }], "LETTER"), /unique/i);
    assert.throws(() => parseSizeInventory([{ size: "36", stockQuantity: 1 }], "LETTER"), /letter sizes/i);
    assert.throws(() => parseSizeInventory([{ size: "XS", stockQuantity: 1 }], "LETTER"), /letter sizes/i);
    assert.throws(() => parseSizeInventory([{ size: "M", stockQuantity: -1 }], "LETTER"), /whole number/i);
  });
});
