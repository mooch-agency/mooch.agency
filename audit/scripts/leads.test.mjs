// isAuditLead: the runner's guard against auditing an AXBeat report request.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isAuditLead } from "./leads.mjs";

test("a homepage audit lead runs", () => {
  assert.equal(isAuditLead({ source: "Homepage audit", auditId: "aud_abc123" }), true);
});

test("an AXBeat lead never runs", () => {
  assert.equal(isAuditLead({ source: "AXBeat", auditId: "axb_abc123" }), false);
});

test("an axb_ row with no Source still never runs", () => {
  assert.equal(isAuditLead({ source: "", auditId: "axb_36b83bac7382dc47a3952684ddb86044" }), false);
});

test("a row with neither Source nor Audit ID runs, as before", () => {
  assert.equal(isAuditLead({ source: "", auditId: "" }), true);
});
