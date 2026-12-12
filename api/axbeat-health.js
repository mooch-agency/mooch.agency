// Vercel cron: is the AXBeat lead form still able to save a lead?
//
// Runs once a day (vercel.json `crons`). It does not submit a lead; it checks
// the two things a submission needs, and emails us if either is broken:
//   - Notion: the token is alive and can still see the Inbound Audit Leads
//     data source (a dead token here is what lost every lead from about
//     August to 9 Nov 2026).
//   - The alert email: the Resend key is alive and a recipient is set.
// Healthy days send nothing. A broken day sends one email and answers 500,
// which also shows as a failed cron in the Vercel dashboard.
//
// The limit of this: if Resend itself is what broke, the alert about it
// cannot go out. Leads still reach Notion in that case, so nothing is lost,
// and the failed cron is visible in Vercel.
//
// Vercel signs cron calls with `Authorization: Bearer $CRON_SECRET`. Without
// that secret set, this refuses every caller rather than run open.
//
// Env: CRON_SECRET, NOTION_TOKEN, RESEND_API_KEY, LEADS_ALERT_TO.

const { guard } = require("./_guard.js");
const { notion } = require("./_notion.js");
const { sendAlert, resendKeyOk, recipients } = require("./_alert.js");
const { DATA_SOURCE_ID } = require("./axbeat-lead.js");

async function findProblems() {
  const problems = [];
  try {
    await deps.notion(`data_sources/${DATA_SOURCE_ID}`, "GET");
  } catch (e) {
    problems.push(`Notion: cannot read Inbound Audit Leads (${(e && e.message) || "unknown"}). New leads are not being saved there; they still arrive by email.`);
  }
  try {
    if (!(await deps.resendKeyOk())) problems.push("Resend: RESEND_API_KEY is missing or no longer valid, so lead alerts are not being sent.");
  } catch (e) {
    problems.push(`Resend: could not check the key (${(e && e.message) || "unknown"}).`);
  }
  if (!recipients().length) problems.push("LEADS_ALERT_TO is not set, so lead alerts have nowhere to go.");
  return problems;
}

// Vercel's cron calls GET. No origin or rate check: the secret below is the
// only door, and a caller without it gets nothing checked.
const ADMIT = {
  methods: ["GET"],
  reply: {
    method: (res) => {
      res.setHeader("Allow", "GET");
      res.status(405).json({ ok: false, error: "method" });
    },
  },
};

const handler = async (req, res) => {
  if (!guard(req, res, ADMIT)) return;
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) {
    return res.status(401).json({ ok: false });
  }

  const problems = await findProblems();
  if (!problems.length) return res.status(200).json({ ok: true });

  console.error("axbeat-health:", problems.join(" | "));
  let alerted = false;
  try {
    alerted = await deps.sendAlert({
      subject: "AXBeat lead form is broken",
      text: [
        "The daily check on the AXBeat report form found:",
        "",
        ...problems.map((p) => `- ${p}`),
        "",
        "Keys live on the Vercel mooch.agency project (Settings > Environment Variables).",
      ].join("\n"),
    });
  } catch (e) {
    console.error("axbeat-health: alert email failed", e && e.message);
  }
  return res.status(500).json({ ok: false, problems: problems.length, alerted });
};

// Test seams, same pattern as the other endpoints.
const deps = { notion, sendAlert, resendKeyOk };

module.exports = handler;
module.exports.deps = deps;
