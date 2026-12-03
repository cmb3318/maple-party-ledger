import test from "node:test";
import assert from "node:assert/strict";
import { formatMeso, formatMesoNumber } from "../public/meso-format.js";

test("uses exact Korean units for the card amounts", () => {
  assert.equal(formatMeso(6_367_166_665), "63억 6716만 6665 메소");
  assert.equal(formatMeso(613_333_333), "6억 1333만 3333 메소");
  assert.equal(formatMeso(545_000_000), "5억 4500만 메소");
  assert.equal(formatMeso(73_200_000), "7320만 메소");
});

test("omits zero groups without rounding at unit boundaries", () => {
  assert.equal(formatMesoNumber(0), "0");
  assert.equal(formatMesoNumber(9_999), "9999");
  assert.equal(formatMesoNumber(10_000), "1만");
  assert.equal(formatMesoNumber(99_999_999), "9999만 9999");
  assert.equal(formatMesoNumber(100_000_000), "1억");
  assert.equal(formatMesoNumber(100_000_001), "1억 1");
  assert.equal(formatMesoNumber(10_000_010_009), "100억 1만 9");
});
