import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { detectImageMimeType, validateUploadedImage } from "./image-storage.service";

describe("uploaded image validation", () => {
  it("recognizes supported image signatures", () => {
    assert.equal(detectImageMimeType(Buffer.from([0xff, 0xd8, 0xff])), "image/jpeg");
    assert.equal(
      detectImageMimeType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
      "image/png",
    );
    assert.equal(detectImageMimeType(Buffer.from("RIFF0000WEBP")), "image/webp");
  });

  it("rejects unsupported data and MIME types that do not match the image", () => {
    assert.equal(detectImageMimeType(Buffer.from("not an image")), null);
    assert.throws(() => validateUploadedImage({
      buffer: Buffer.from([0xff, 0xd8, 0xff]),
      mimetype: "image/png",
    }), /does not match/i);
  });
});
