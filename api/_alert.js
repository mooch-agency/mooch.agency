// api/_alert.js: one plain-text email to us, through Resend.
//
// Why this exists: the AXBeat form's Notion token was dead from about August
// to 9 Nov 2026 and every lead in that window vanished without a sound. Now
// each lead is also emailed to us as it arrives, carrying the lead itself, so
// a Notion failure can no longer lose one, and the daily health check
// (api/axbeat-health.js) emails us the day a token dies.
//
// Resend is already in the stack (audit/scripts/send-report.mjs sends the
// audit reports through it from the verified mooch.agency domain), so this
// adds no service and no package: one fetch.
//
// Env (Vercel `mooch.agency` project, none committed):
//   RESEND_API_KEY   Keystore > Resend (same key the audit batch uses)
//   LEADS_ALERT_TO   who gets the alerts, comma-separated
//   ALERT_FROM       optional sender, defaults to the public business address

const FROM = process.env.ALERT_FROM || "Mooch alerts <hey@mooch.agency>";
const TIMEOUT_MS = 8000;

function recipients() {
  return String(process.env.LEADS_ALERT_TO || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Throws if the alert cannot be sent, so the caller can decide what that means.
 * @param {{ subject: string, text: string }} msg
 * @param {{ fetchImpl?: typeof fetch }} [opts] fetchImpl is for tests
 */
async function sendAlert({ subject, text }, { fetchImpl } = {}) {
  const key = process.env.RESEND_API_KEY;
  const to = recipients();
  if (!key) throw new Error("RESEND_API_KEY not set");
  if (!to.length) throw new Error("LEADS_ALERT_TO not set");
  const res = await (fetchImpl || fetch)("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ from: FROM, to, subject, text }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return true;
}

// Is the Resend key alive? There is no "whoami" for a sending-only key, so ask
// for the domain list: a full-access key gets 200, and a live sending-only key
// gets 401 restricted_api_key, which still proves Resend knows the key. Any
// other answer (invalid, revoked, missing) means alerts would not go out.
/** @param {{ fetchImpl?: typeof fetch }} [opts] fetchImpl is for tests */
async function resendKeyOk({ fetchImpl } = {}) {
  const key = process.env.RESEND_API_KEY;
  if (!key) return false;
  const res = await (fetchImpl || fetch)("https://api.resend.com/domains", {
    headers: { authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.ok) return true;
  const data = /** @type {any} */ (await res.json().catch(() => ({})));
  return res.status === 401 && data && data.name === "restricted_api_key";
}

module.exports = { sendAlert, resendKeyOk, recipients };
