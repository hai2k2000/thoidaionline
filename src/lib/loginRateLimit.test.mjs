import assert from "node:assert/strict";
import test from "node:test";
import { clearLoginAttempts, consumeLoginAttempt } from "./loginRateLimit.ts";

const now = 1_000_000;

test("one client is blocked after 5 failed tries on an account", () => {
  for (let i = 0; i < 5; i += 1) assert.equal(consumeLoginAttempt("1.1.1.1:an", "an", now).allowed, true);
  const blocked = consumeLoginAttempt("1.1.1.1:an", "an", now);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfter > 0);
  clearLoginAttempts("1.1.1.1:an", "an");
});

test("guessing one account from many addresses is blocked after 20 tries", () => {
  let last;
  for (let i = 0; i < 21; i += 1) last = consumeLoginAttempt(`10.0.0.${i}:binh`, "binh", now);
  assert.equal(last.allowed, false);
  assert.equal(consumeLoginAttempt("10.9.9.9:other", "other", now).allowed, true);
});

test("a successful login clears both the client and account counters", () => {
  for (let i = 0; i < 19; i += 1) consumeLoginAttempt(`10.1.0.${i}:chi`, "chi", now);
  clearLoginAttempts("10.1.0.0:chi", "chi");
  assert.equal(consumeLoginAttempt("10.1.0.200:chi", "chi", now).allowed, true);
});

test("counters reset after the 15 minute window", () => {
  for (let i = 0; i < 6; i += 1) consumeLoginAttempt("2.2.2.2:dung", "dung", now);
  assert.equal(consumeLoginAttempt("2.2.2.2:dung", "dung", now + 15 * 60 * 1000 + 1).allowed, true);
});
