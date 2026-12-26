# AXBeat page notes

The reasoning behind parts of `axbeat.html`, moved out of its comments on 26 Dec
2026. The page has no build step, so its comments ship to every reader: at 47 KB
compressed the page missed CI's mobile speed budget.
Each note is pointed to by number from the code it explains. Keep short comments
in the page and put anything longer than a few lines here.

## 1. Band: one measure, shared with every other page

One band now (hero plus board), between the strip and the colophon, styled
exactly like index.html's .section: house rhythm for vertical air, --pad-x for
the gutter, a hairline underneath to mark the next band starting. The CTA band
and the method-notes band it also used to carry are both gone, the first into
each opened row and the second behind the hero's own "How it works" disclosure.
Kept as a class rather than folded into the section: the no-JS board baked above
uses it too. Used to be a flat clamp() that boxed the whole page's content
narrower than the hero text sitting above it in .strip; --pad-x here matches
that hero's own gutter instead, so the two share a left edge. max-width adds the
gutter back on both sides (box-sizing:border-box) so the CONTENT measure still
caps at --max, the same as .section-inner does with a separate element: one box
does both jobs here because .pad has no spare wrapper to split them across.

## 2. overflow-y:visible does not work here

overflow-y:visible does not work here: the spec forces both axes into the same
visible/non-visible category when only one is set, so overflow-x:auto alone was
already computing overflow-y as auto, and a table 22 rows tall accumulates
enough subpixel rounding (measured 14px on this scan) to trip it, painting a
near-invisible vertical scrollbar nobody asked for. overflow-y:clip is the value
the spec exempts from that pairing, so it does not get coerced to auto: the
stray 14px is clipped instead of scrolled, which costs nothing since it was
rounding noise, not content. Horizontal scroll is the only thing this wrapper is
for, on a narrow phone the table itself doesn't collapse for.

## 3. Chain mark beside the name

Chain mark beside the name. Every vendored logo (axbeat-logos/) already carries
its own brand-colour backdrop (a filled square or circle baked into the PNG, per
L2Beat's icon set), so it reads the same on the paper and the dark start-screen
without a second dark-mode treatment; the radius here just softens the few
square ones to match the page's own 7px pill/tag corners. display:flex +
width:fit-content, not inline-flex: as an inline-level box this sat on the row's
text baseline, which the body's 1.5 line-height parks a couple of px above the
row's true middle (measured -2.8px against .rank and .score, both already
block-level for the same reason). A block-level flex box has no baseline to sit
on, so table.board td's own vertical-align:middle centres it directly instead,
matching .score exactly; width:fit-content stops the now-block box stretching to
the cell's width.

## 4. The score bar

score: a segmented bar, one tick per scored check, filled left to right in
--success up to how many that host passed and --pip-off past it (concept 04 in
the lo-fi score/16 mocks, Tahi's pick over thirteen alternatives on 17 Sep,
replacing the five-slice pie that showed Cloudflare's level instead). This is
the one colour on the whole board, and deliberately: a check passing or failing
is a genuine pass/fail, unlike AI Rules a few columns over, which says who a
site addresses and never whether they are welcome (see the AI Rules comment
below .platpill). One is a result, the other is a fact, and only the result gets
green. Real SVG <rect>s rather than a striped background or a conic-gradient, so
the shape survives print and engines that skip gradients. The category breakdown
still belongs to the opened panel below, not this cell, which only has to say
how many of the host's scored checks passed. The number beside the bar changed
meaning along with it: it used to be Cloudflare's level out of 5 (still baked,
still named in the sr text below, just no longer the headline figure); it now
reads "found/total" against this host's own count of scored checks
(scoredChecks() below), the same figure the opened panel already prints as
"Found x/16". line-height:1 on both the cell and the numeral, plus the svg's own
fixed box, is what actually centres the bar against the numeral and the row's
chain name: without it the font's own leading pushed the numeral a couple of px
below the bar's optical middle.

## 5. display:flex, not inline-flex, which is the centring fix

display:flex, not inline-flex, and that is the whole centring fix. As an inline
box this sat on the line's text baseline, which a flex box holding the svg and
13px text resolves a couple of px above where a plain text cell does, so the
score rode high against the chain name beside it. A block-level flex box has no
baseline to sit on: the cell's own vertical-align:middle centres it, measured at
0.25px off .brand across every row, and no magic number is carried. Unchanged by
the pie-to-bar swap: the fix is about the flex box having no baseline, not about
the svg's own size.

## 6. Rank moves

Where the chain sat on the last published board, as a triangle and a count right
after the score: ▲3 up three places, ▼4 down four, nothing when it held its
place. Baked as row.was (see movesFrom in scripts/axbeat-data.mjs), and a RANK
move, not a checks delta: positions are what a reader compares (Tahi's call, 5
Nov 2026, over a checks +/- and a ghost tick in the bar). Chosen from four mocks
on 5 Nov: a marker beside the rank digit read as invisible even at 12px; a
separate Move column squeezed the chain name to "Optimis" on a phone; this sits
in the score cell's spare room instead. Green and red are a second use of the
board's one colour (see the score comment above): accepted, because a rank move
is a result, like a pass. margin-left:auto pins every marker to the cell's right
edge (Tahi, 16 Nov 2026): beside the number it drifted left on a shorter score
("6/17" vs "13/17"), so the column of markers read ragged.

## 7. The builder name as a bordered tag, not loose mono text

The builder name as a bordered tag, not loose mono text: it is a different kind
of fact from the chain name and the url above it, and the outline is what
separates it from the rest of the row's copy at a glance. display:flex +
width:fit-content, not inline-block, for the same reason as .chainname above:
inline-block baseline-aligns to the row's 1.5 line-height strut and rode 2.8px
above the row's true middle. Block-level removes the baseline entirely and lets
the td's own vertical-align:middle centre it.

## 8. AI Rules, read off what robots.txt says to AI crawlers specifically

AI Rules, read off what robots.txt says to AI crawlers specifically. No .aipill
of its own: it takes .platpill's tag as-is, deliberately, because this is the
same kind of column as Built on now, an observed fact about the host with no
tier between its four values (see AI_POLICY below). An earlier version gave one
state ("named") a solid ink fill to mark it out as worth stopping on, which
claimed more than the scan supports: Cloudflare's check reports whether a site's
robots.txt names AI crawlers, never whether it welcomes them (naming GPTBot to
block it and naming it to allow it both read as "named"), and the score agrees,
awarding the same pass to "named" and "blanket" alike. A reader comparing the
two on sight would have learned a ranking neither the check nor the score makes.

## 9. The board column

The board column. Controls and table share one measure with the hero and
everything else on the page now (see .pad): no width of its own here, just the
14px font-size base so the colgroup's em widths (col.c-chain etc.) resolve
against the table's size rather than whatever .pad happens to inherit. It used
to carry its own capped measure, narrower than the page's; that mismatch is
exactly what made the board float centred under left-aligned hero text, so the
cap is gone and one measure governs.

## 10. Column widths live here rather than on the colgroup, because an inline style on a <col> outranks every stylesheet rule

Column widths live here rather than on the colgroup, because an inline style on
a <col> outranks every stylesheet rule: the first attempt at narrowing these for
a phone was written as a media query against inline widths and did nothing at
all. 3.5em on the rank, not 2.5em, because fixed layout plus ellipsis clipped
the two-digit ranks ("10" rendered as "1..."); 9.5em on score fits its own
header ("Website score"/"Docs score") rather than the bar and numeral it holds,
which need far less (the bar is one 3px tick plus a 1px gap per scored check:
63px at 16, 71px at 18 from 7 Dec 2026). Only rank and score carry a width,
because only they hold something of a fixed size: two digits, and a bar beside
"n/total". The four text columns declare none at all, which is what makes them
equidistant: table-layout: fixed splits whatever is left of the row evenly
between every column with no declared width, so the four come out identical at
any container width (measured at 940px: 166/166/166/166) without this file
guessing a number. An earlier pass left ai and plat on fixed ems while chain and
url were auto, so those two swallowed the whole slack and the row read as two
fat columns and three thin ones. Declared in reading order (rank, chain, url,
plat, ai, score), matching the colgroup and markup below.

## 11. The open row: found and missing, in words

Replaces the five-pip rung ladder (dropped 16 Sep), then reworked again to match
the approved hi-fi mock (axbeat_typeonly_hifi.html): balanced columns, dotted
leaders and a real status value per check, rather than a found/missing tick.
Found is first in the markup and stays first at every width, including the stack
under 720px (see the media query below): the mock keeps one DOM order
throughout, and an earlier version of this panel reordered Missing to the top on
mobile, which is no longer the rule. Columns are even 1fr/1fr now, not weighted
by count: the mock reads two matched lists, and a Missing column stretched to
fit thirteen items while Found sat cramped at three was drift from that, not a
refinement of it.

## 12. The report ask, inside the opened panel

The form also appears in .askband under the board and in the floating .rcard,
both since 26 Dec after a foot card was cut on 17 Sep. This one lands in the
found column's own empty space: found is usually the shorter of the two lists
here, and the grid stretches both columns to the taller one's height, so a short
Found list already leaves a blank run underneath it. No card chrome (border,
shadow, background), just a hairline rule, so it reads as part of the panel
rather than a pitch bolted onto it. See rowCta() for the markup. .rowcta is the
only place these three ever render, so each carries its panel-width values
directly. They used to be base rules sized for the foot card with a .rowcta
override on top of each; with the card gone that was two values per property and
only ever one of them winning.

## 13. width:100%, not auto and not a fixed em

width:100%, not auto and not a fixed em. Under table-layout:fixed the fixed
columns are laid out first and a 100% column takes exactly what is left, so
chain absorbs the whole of the hidden columns' space: measured at 956px, rank 49
+ chain 678 + score 133 = 860, the table's own width, with nothing stranded.
auto lands at about a quarter of the remainder here, and the fixed ems this
replaced left the table filling a fraction of its container with a long blank
run after the score.

## 14. ui.css's .colophon-dark is written for a light-mode palette

ui.css's .colophon-dark is written for a light-mode palette: it paints
var(--black) and writes in var(--paper), which is a dark slab on a white page.
This page swaps both of those tokens in dark mode, so without this the footer
inverts into a LIGHT slab at the bottom of a dark page, and its --muted text
lands at 2.91:1. Repoint the footer at this page's dark values instead, so it
stays what it is meant to be. Everything here is a token, never a literal. Worth
knowing: CI's axe job runs in the default light scheme, so it does not see this.
It was found by running axe with the dark scheme emulated.

## 15. Score markup: bar plus the number

Bar plus the number. One tick per scored check (scoredChecks() below), filled
left to right in --success (see :root, and the comment above .barmeter for why
this is the one column on the board allowed a colour). Replaces the five-wedge
pie that showed Cloudflare's level (dropped 17 Sep, concept 04 of the lo-fi
score/16 mocks, Tahi's pick): the visible figure now reads "found/total" scored
checks, the same count the opened panel already prints as "Found x/16", not the
level out of 5. The level itself is not dropped, only demoted: it no longer
decides the row's rank (checks found does, see sorted()), but it still names the
host's own tier, just for screen readers now rather than as the headline figure.
The name comes off the scanned host, which is Cloudflare's own word for that
level, because the page's whole claim is that the scores are theirs unaltered.
LEVEL_NAME is only the fallback, and only ever fills a level nothing reached.

## 16. Real <rect>s, not a single fill on a striped background

Real <rect>s, not a single fill on a striped background: a gradient or a
repeating pattern is one rendering engine away from not printing, where rects
always draw, the same reasoning the old pie used for real wedges over a
conic-gradient. Unfilled ticks use --pip-off so a 0/total host still reads as a
present (if empty) bar instead of a gap in the row. `total` is this host's own
count of scored checks, never hardcoded: it went 16 to 17 on 2 Nov 2026 and 17
to 18 on 7 Dec 2026 (Search for Agents), and every host on the 7 Dec scan
carries all 18 (see scoredChecks()), but the bar has to hold whatever count a
future scan actually returns.

## 17. One column of an opened row

One column: a heading carrying its own count against the scored total ("Found
3/16"), up to five checks, then, when there are more, a "Show N more" toggle for
the rest. moreId is unique per row and column, so opening Found never touches
Missing and vice versa; fillPanel wires the button the first time a panel is
built (see wireDisclosures below). extra is the report ask (see rowCta()): only
Found ever gets one, so it's passed in rather than given its own kind ===
"found" branch here.

## 18. Markup for the report ask inside the panel

The report ask, inside the panel (Tahi's call, 17 Sep), after a spell living as
one board-wide card at the foot. Since 26 Dec 2026 it is there too. One field, a
whole work email. The board is no longer a domain allowlist (see
api/axbeat-lead.js), so there is nothing left to fix a domain to, and row.domain
only ever fills the placeholder, a hint rather than a constraint. data-chain
names the panel the lead came from, for analytics alone: it never leaves the
browser (see wireReportForms). id is the row's own panel id, which is what keeps
the input's id unique across every open row.

## 19. What built the docs, or "Not detected" when nothing on the builder list was found

What built the docs, or "Not detected" when nothing on the builder list was
found. The build script picks this out of Cloudflare's detection list; see
scripts/axbeat-data.mjs for what qualifies as a builder and why the host is
deliberately not shown. Cloudflare's detection still misses some builders (on
the 2 Nov 2026 scan: Webflow, React on Vite, and Next.js behind a rewrite, all
on websites), so a null builder is a gap in the scan and must never read as a
verdict like "Custom". Issue #120 has the earlier misses.

## 20. The AI access policy

The AI access policy, read at build time off Cloudflare's robotsTxtAiRules check
(see aiPolicyFrom in scripts/axbeat-data.mjs) and only labelled here. Four
states, named close to Cloudflare's own message rather than sorted into a
"better/worse" pair, because the check does not support that read: "named" says
a site addresses AI crawlers by name, never that it welcomes them (naming GPTBot
to block it and naming it to allow it both land here), and the score treats
"named" and "blanket" as the same pass. "none" (a robots.txt with no rule a
crawler can use) and "no-robots" (no robots.txt at all) stay two different
labels for two different facts, rather than one "missing" covering both. The
long form goes in the cell's screen-reader text, so the short column label is
never the only thing saying what it means. No title on top of it: the two
strings are near-identical, and some screen readers announce both.

## 21. The fold, in order

The fold, in order: eyebrow, headline, lede, then the "How it works" pill and
what it discloses. The scan date lives in the nav, not here. Frontloads only
what a first-time reader needs before scrolling. The disclosure holds the method
in one paragraph plus the missing-chain link; anything about one chain lives in
that chain's own row panel, not here. The no-JS board states the same method
fact in the open (see .caveat), since there is no JS there to open a disclosure
with.

## 22. The form only says sent once the server does

Pessimistic: the form locks while the request is in flight and only says it
worked once the server says so, because the whole promise of this form is that
something arrives. Runs against every form.mail under root: one compact form per
opened row (rowCta()), wired exactly once via the dataset.wired guard below
regardless of how many times fillPanel calls in. State is the shared lead-form
lifecycle (form-state.js) on the form's own data-state, and the outcome lands on
whichever form the current render holds for the chain (liveLeadForm), never on a
node a view switch detached. The row's data-chain is posted with the email so
the alert and the Notion row name the chain; the server stores it as a label and
checks nothing against it (see api/axbeat-lead.js).

## 23. Per-row links

Per-row links, added 28 Sep 2026 so launch outreach can send each chain straight
to its own row: /axbeat#base opens Base's row on the Website view and scrolls it
to the top. The slug is baked by scripts/axbeat-data.mjs from the display name
(Base -> base, ADI Chain -> adi-chain) and is also the id on the no-JS table's
row, so the same link lands without JS too. A hash that names no row does
nothing. hashchange covers a reader editing the address bar on the page; a link
that names a row already open leaves it open. Runs on DOMContentLoaded, not
straight after renderA: the analytics stub (window.va) is defined further down
the page, so an open fired from here would silently drop its axbeat_row_open
event, the one that says a link sent to a chain was actually followed. Instant,
not the page's smooth scroll: the reader has just arrived, there is nothing to
animate from.

## 24. Self-hosted headline font

The largest thing painted on mobile waits for Instrument Serif. From Google it
needs two more origins (the stylesheet, then the font), which put the page over
the 2.5s mobile budget on some runs and under it on others (26 Dec 2026: 2.57s
in CI, 1.55s to 2.58s locally). The same font from `/fonts` measured 1.73s on
all three local runs. `unblocked.html` does the same for the same reason.
