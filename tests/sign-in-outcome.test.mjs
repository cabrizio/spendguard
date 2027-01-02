import { test } from "node:test";
import assert from "node:assert/strict";
import { signInStatus } from "../src/lib/auth/sign-in-outcome.ts";

// 004 T021 / FR-010: an unapproved address looks exactly like a sent link.
test("sign-in responses stay indistinguishable", () => {
  assert.equal(signInStatus(null), 204);
  assert.equal(signInStatus({ status: 422, code: "signup_disabled" }), 204);
  assert.equal(signInStatus({ status: 422, code: "otp_disabled" }), 204);
  assert.equal(
    signInStatus({ status: 400, code: "email_address_invalid" }),
    204,
  );
});

test("only rate limits and outages are reported", () => {
  assert.equal(
    signInStatus({ status: 429, code: "over_email_send_rate_limit" }),
    503,
  );
  assert.equal(signInStatus({ status: 500 }), 503);
  assert.equal(signInStatus({ status: 503 }), 503);
  assert.equal(signInStatus({}), 503);
});
