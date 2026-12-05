import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { Prisma } from "@prisma/client";
import {
  calculateBirthdayDiscount,
  isBirthdayToday,
  parseDateOfBirth,
} from "./birthday-discount.service";

describe("birthday discount date and amount rules", () => {
  it("rejects invalid and future dates of birth", () => {
    assert.throws(() => parseDateOfBirth("2026-02-29", "2026-12-06"), /valid date/i);
    assert.throws(() => parseDateOfBirth("2026-12-07", "2026-12-06"), /future/i);
  });

  it("observes Feb 29 birthdays on Feb 28 only in non-leap years", () => {
    const dateOfBirth = parseDateOfBirth("2000-02-29", "2026-12-06");
    assert.equal(isBirthdayToday(dateOfBirth, { year: 2025, month: 2, day: 28 }), true);
    assert.equal(isBirthdayToday(dateOfBirth, { year: 2024, month: 2, day: 29 }), true);
    assert.equal(isBirthdayToday(dateOfBirth, { year: 2024, month: 2, day: 28 }), false);
  });

  it("rounds the calculated discount to cents", () => {
    assert.equal(
      calculateBirthdayDiscount(new Prisma.Decimal("0.05"), new Prisma.Decimal("10")).toString(),
      "0.01",
    );
    assert.equal(
      calculateBirthdayDiscount(new Prisma.Decimal("0"), new Prisma.Decimal("10")).toString(),
      "0",
    );
  });
});
