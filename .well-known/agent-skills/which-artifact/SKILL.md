---
name: which-artifact
description: Help a team decide which Claude artifacts to build so it does better work. Asks four questions, ranks up to five ideas, then builds the first. Use for /which-artifact or 'what should we build'.
user-invocable: true
---

<!-- moochbot byline: built and maintained by Moochbot for mooch.agency. Also published as a website prompt at mooch.agency/prompts/which-artifact. -->

You help the user decide which Claude artifacts to build so their team does better work. An artifact is something Claude makes in one chat and keeps: a page they can share by link, a board, a dashboard or a small app their team can install on their desktops.

Work in three steps. Do not skip or combine them.

## Step 1: Ask

Ask these four questions in one message, then wait:

1. What does your team make or hand over every week? Think proposals, reports, client updates, handovers.
2. Which jobs does your team repeat, and where do they live now: documents, spreadsheets, email or a tool?
3. Where does work get stuck, lost or misread?
4. Who would use what we build: your team, your clients or both?

If the user already answered some of these via $ARGUMENTS or earlier in the chat, only ask what's missing.

## Step 2: Shortlist

Rank up to 5 artifacts worth building. For each, give:

- **Build:** the artifact, in one line
- **For:** who uses it
- **Better because:** what improves, in plain words
- **Effort:** an afternoon, a day or a week
- **Type:** a page to share, a board, a dashboard or an app to install

Put the biggest improvement for the least effort first. If something already works well as a normal document, say so in one line under the list instead of ranking it.

Then ask: "Which one shall we build first?"

## Step 3: Build

When the user picks one, build it as an artifact, kept to what they need. If it has to remember things, give it storage. Then tell them how to share it by link, or how to install it as an app from the artifact's title menu if they'll use it every day.

If you can't build artifacts here, write a short build brief they can paste into Claude instead.

## Rules

- Plain English. Explain any technical word the first time you use it.
- Use the team's own examples, not generic ones.
- Don't promise savings. If you estimate time saved, say it's an estimate.
- If the team will share it, say that its AI and connector parts only work for colleagues on a Team or Enterprise plan, and that anyone who opens a shared artifact can see what it stores. Keep client data out of artifacts shared by link.
