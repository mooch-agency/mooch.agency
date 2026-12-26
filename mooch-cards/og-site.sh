#!/usr/bin/env bash
# Regenerates every mooch.agency share card from the one house template.
#
# The template is the homepage card: hairline frame, mono eyebrow with a leading
# tick, Instrument Serif display, and a footer running context on the left
# against the domain on the right. Nothing here should deviate from that; if a
# page needs a different shape, change the template, not one card.
#
#   pnpm cards:build            # rebuild + stamp every card, in place
#   ./mooch-cards/og-site.sh /tmp/preview   # render elsewhere to compare first
#
# This file exists ONLY here. The private mooch-cards repo has the same renderer
# (Natalie uses it for brand work) but no og-site.sh, so there is nothing to keep
# in sync: card copy is site content and lives with the pages it describes.
#
# The renderer alongside it is a vendored copy, which is deliberate. It pins the
# cards to a known engine, so they stay reproducible from this repo alone with no
# network and no access to a private repo. To take a rendering improvement from
# mooch-cards, copy the changed file across on purpose.
#
# Adding a page = one card block below: name, eyebrow, title, subtitle, domain.
# Frame, footer meta and format come from card(); watermarks are suppressed on
# framed cards by the renderer itself. Pick --scale so the text block clears the
# footer, then eyeball the PNG (satori has no auto-fit).
#
# `pnpm cards:build` runs this and then stamps every URL with a hash of the new
# bytes. That stamp is what stops Telegram and X serving a card from months ago.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"

# No argument: write each card straight to the name the site serves it under, so
# building IS installing and there is no copy step to forget. Pass a directory to
# render into that instead, for previewing or diffing without touching the site.
PREVIEW="${1:-}"
[ -n "$PREVIEW" ] && mkdir -p "$PREVIEW"
COUNT=0

if [ ! -x "$HERE/node_modules/.bin/tsx" ]; then
  echo "Renderer deps missing. Run: cd \"$HERE\" && pnpm install" >&2
  exit 1
fi

# Shared template chrome. A card can still override any flag (last one wins),
# e.g. a different --meta for a card whose footer context isn't the house line.
card() {
  local name="$1"; shift
  local out
  if [ -n "$PREVIEW" ]; then
    out="$PREVIEW/$name.png"
  elif [ "$name" = "home" ]; then
    out="$ROOT/og-image.png"   # brand card, and the site-wide fallback
  else
    out="$ROOT/og-$name.png"
  fi
  # --tsconfig is explicit so this runs from anywhere: tsx looks for a tsconfig
  # relative to the working directory, and without the JSX settings in ours it
  # falls back to the classic transform and dies with "React is not defined".
  "$HERE/node_modules/.bin/tsx" --tsconfig "$HERE/tsconfig.json" "$HERE/card.ts" hero \
    --format og --frame --meta "London / Lisbon" \
    --out "$out" "$@" >/dev/null
  COUNT=$((COUNT + 1))
  echo "  $name"
}

echo "Brand"
# Subtitle is the homepage hero deck, verbatim, so the card and the page agree.
card home \
  --eyebrow "AI automation & UX" \
  --title "*Mooch.*" \
  --subtitle "We design products people want to use,\nand AI automations they can't live without." \
  --domain "mooch.agency" \
  --scale 1.45

echo "Playthings and tools"
card say-less \
  --eyebrow "Claude Code Plugin" \
  --title "Make Claude\n*say less.*" \
  --subtitle "Say Less cuts Claude Code fluff by 71%." \
  --domain "mooch.agency/say-less" \
  --dark --scale 1.15

card paulgraham \
  --eyebrow "Plaything" \
  --title "Write like\n*Paul Graham.*" \
  --subtitle "Write articles as clearly as Paul Graham." \
  --domain "mooch.agency/paulgraham" \
  --scale 1.15

card deslop \
  --eyebrow "Prompt" \
  --title "*/deslop*" \
  --subtitle "Remove the red flags of AI writing." \
  --domain "mooch.agency/prompts/deslop" \
  --tint prompt --scale 1.45

card soundlikeme \
  --eyebrow "Prompt" \
  --title "*/soundlikeme*" \
  --subtitle "Make AI write in your voice." \
  --domain "mooch.agency/prompts/soundlikeme" \
  --tint prompt --scale 1.1

card which-artifact \
  --eyebrow "Skill + prompt" \
  --title "*/which-artifact*" \
  --subtitle "Find the Claude artifacts\nworth building for your team." \
  --domain "mooch.agency/prompts/which-artifact" \
  --tint prompt --scale 1.0

card creditcards \
  --eyebrow "Community index" \
  --title "Credit *Cards*" \
  --subtitle "The first 50 projects built on\nJack Butcher's Credits." \
  --domain "mooch.agency/creditcards" \
  --tint plaything --scale 1.3

card unblocked \
  --eyebrow "Plaything" \
  --title "*Unblocked.*" \
  --subtitle "A generative art project that turns words into hero banners." \
  --domain "mooch.agency/unblocked" \
  --scale 1.3

# No `ready` card: /ready was retired in the Phase 0 roadmap decision and now
# 301s to /, so a sharer never reaches a page that would use one.

echo "Pages"
# Subtitle is the page's own description line, so the card and the page agree.
card privacy \
  --eyebrow "Policy" \
  --title "*Privacy* policy." \
  --subtitle "No tracking cookies or pixels, no third-party ads." \
  --domain "mooch.agency/privacy" \
  --scale 1.45

# The full list of our own builds. Title and subtitle are the page's own h1 and
# lead (minus its last sentence), so the card and the page agree.
card work \
  --eyebrow "Products & Playthings" \
  --title "Everything we've *built.*" \
  --subtitle "Products we ship, prompts you can steal,\nthings we built for fun." \
  --domain "mooch.agency/work" \
  --scale 1.0

echo "Measures"

# Subtitle is the board's own lede, minus the chain count: the card outlives a
# weekly re-scan, and a number baked into artwork is the one thing on this page
# that cannot re-derive itself.
card axbeat \
  --eyebrow "Agent experience" \
  --title "How *agent friendly*\nis your Layer 2?" \
  --subtitle "Ethereum L2s ranked by how well agents can read their website and docs." \
  --domain "mooch.agency/axbeat" \
  --scale 1.15

# The paid offer that hangs off the board. No price on the card, for the same
# reason as the board's chain count: artwork outlives a change.
card axbeat-task-test \
  --eyebrow "AX Task Test" \
  --title "Fix your AX. *Grow* your chain." \
  --subtitle "We find the gaps in your agent experience\nand help you plug them in 1 week." \
  --domain "mooch.agency/axbeat/task-test" \
  --scale 0.85

echo "Selected work"

card gov-uk \
  --eyebrow "Selected work" \
  --title "*GOV.UK*" \
  --subtitle "Accessibility audits and service design for services millions rely on." \
  --domain "mooch.agency" \
  --scale 1.6

card british-airways \
  --eyebrow "Selected work" \
  --title "British *Airways*" \
  --subtitle "UX research across BA's digital products, from friction points to fixes." \
  --domain "mooch.agency" \
  --scale 1.15

card ethereum \
  --eyebrow "Selected work" \
  --title "Ethereum *Foundation*" \
  --subtitle "Rewriting ethereum.org in plain English, without losing technical accuracy." \
  --domain "mooch.agency" \
  --scale 1.0

card zksync \
  --eyebrow "Selected work" \
  --title "*zkSync*" \
  --subtitle "UX research for an Ethereum Layer 2: developer experience and bridging." \
  --domain "mooch.agency" \
  --scale 1.6

card octant \
  --eyebrow "Selected work" \
  --title "*Octant*" \
  --subtitle "UX research and product strategy for public goods funding." \
  --domain "mooch.agency" \
  --scale 1.6

card big-debate-club \
  --eyebrow "Selected work" \
  --title "Big Debate *Club*" \
  --subtitle "Brand, product and growth strategy for a youth debate platform." \
  --domain "mooch.agency" \
  --scale 1.1

card lisbon-restaurant-group \
  --eyebrow "Selected work" \
  --title "Lisbon *Restaurant* Group" \
  --subtitle "AI review automation: Google reviews turned into drafted replies." \
  --domain "mooch.agency" \
  --scale 0.95

card ethux \
  --eyebrow "Selected work" \
  --title "*EthUX*" \
  --subtitle "Ethereum UX guidance for humans and AI agents, tested blind before it merged." \
  --domain "mooch.agency" \
  --scale 1.45

echo
echo "Wrote $COUNT cards to ${PREVIEW:-$ROOT}"
