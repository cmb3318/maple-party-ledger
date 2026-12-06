import test from "node:test";
import assert from "node:assert/strict";
import { squarify } from "../public/treemap.js";

const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6,
  actual + " differs from " + expected);

function validate(items, bounds) {
  const result = squarify(items, bounds);
  const weights = items.filter(item => Number.isFinite(item.amount) && item.amount > 0);
  const totalWeight = weights.reduce((total, item) => total + item.amount, 0);
  const expectedArea = bounds.width * bounds.height;
  assert.equal(result.length, weights.length);
  if (result.length) close(result.reduce((sum, a) => sum + a.width * a.height, 0), expectedArea);
  for (const [i, a] of result.entries()) {
    assert.ok(a.width > 0 && a.height > 0);
    assert.ok(a.x >= bounds.x && a.y >= bounds.y);
    assert.ok(a.x + a.width <= bounds.x + bounds.width + 1e-6);
    assert.ok(a.y + a.height <= bounds.y + bounds.height + 1e-6);
    close(a.width * a.height, expectedArea * a.item.amount / totalWeight);
    for (const b of result.slice(i + 1)) {
      const xOverlap = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const yOverlap = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      assert.ok(xOverlap <= 1e-6 || yOverlap <= 1e-6);
    }
  }
  return result;
}

test("squarify covers responsive bounds without overlap and with proportional areas", () => {
  const items = [9, 8, 6, 5, 3, 2, 2, 1, 0, -2, Infinity].map(amount => ({amount}));
  validate(items, {x: 0, y: 0, width: 1237.5, height: 540.25});
  validate(items, {x: 3, y: 6, width: 300, height: 712});
  validate(items, {x: 4, y: 7, width: 23.31, height: 32.21});
  assert.equal(items[10].amount, Infinity);
});

test("four equal shares of a square give four square tiles", () => {
  const items = Array.from({length: 4}, () => ({amount: 1}));
  for (const tile of validate(items, {x: 0, y: 0, width: 100, height: 100})) {
    close(tile.width, 50);
    close(tile.height, 50);
  }
});

test("no valid weight and collapsed bounds draw no tiles", () => {
  assert.deepEqual(squarify([{amount: 0}, {amount: NaN}], {x: 0, y: 0, width: 25, height: 5}), []);
  assert.deepEqual(squarify([{amount: 5}], {x: 0, y: 0, width: 0, height: 12}), []);
});
