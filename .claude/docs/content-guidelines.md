# Content Guidelines

Quality checklist for new content. Full guides:
`docs/src/content/resources/content-review-guide.md` and
`docs/src/content/resources/new-general-guidelines.md`.

## Economic

- Buildings in effects cost money. Use the scripted building effects, which include the
  building slot.
- Trade opinion or a budget law change alone is filler. Pair it with another effect.
- A country tree must meet or exceed the generic tree's focus count. Count the generic
  tree before merging a new country.
- Starting factories match real GDP PPP and must not be changed.
- GDP per building and resource comes only from the `@gdp_*` constants in
  `common/scripted_effects/00_money_system.txt`.

## Political

- Parties founded after January 1, 2000 stay hidden until an event or trigger creates
  them.
- Each leader has at least 2 traits, at least 1 with an effect.
- Content is politically neutral and objective.
- Every party has a description and an icon.
- Permanent effects on another nation come from an event, so the target has a choice.
- No free cores. Require 80% compliance or an integration mechanic.
- Aim for 10 to 15 flavor events per country.

## Visual

- Every focus has an icon and `search_filters`.
- Use tooltips for event outcomes triggered from focuses.
- At most one meme GFX per content set.
- No unlocalised strings. A focus description is not blank and does not repeat the name.
- Starting national spirits have descriptions. A removable one says how.

## AI

- Add game rules for AI customisation and AI logic that prevents self-destructive
  choices.
- Do not use `add_ai_strategy` in effects.
- Events that target another nation weigh the AI by opinion, influence, and the
  variable the choice changes. A flat base, or a proxy that zeroes the sensible
  option, makes the outcome fixed. See "Situation weights" in `event-reference.md`.
- The AI must be able to use any custom GUI.

## Code

- Log every effect. Give every focus `ai_will_do`.
- No empty `allowed`, `available`, `cancel`, or `bypass` blocks.
- Use `relative_position_id` in focus trees.
- Tags are capitalised in script ids (`SPR_focus_name_here`).
- A focus that spends treasury takes the bankruptcy guard in `search-filters.md`.

## Balance

- No path, idea, or option is weaker than its alternative in every dimension. Each
  choice has a distinct advantage and a distinct drawback.
- Buff or remove a strictly dominated option.
- Currency and alliance transitions never feel like a downgrade.
- Test: if a player could pick the same option every campaign with no trade-off, it is
  not yet a real choice. `cfa_franc_2` against `the_eco` is a pair done well.
- A poor or historically wrong path stays open to the player. Only the AI is steered
  away from it (`bad-choices-allowed` in the Focus Tree Standard).

## Variety

A tree can be balanced and still formulaic. The numbers and checks for reward mix,
forks, own mechanics, AI paths and performance are in
[Focus Tree Standard](focus-tree-standard.md). Compare a new tree against Ukraine
(`05_ukraine.txt`) as well as Iran (`05_iran.txt`) or Spain (`05_spain.txt`).

## Miscellaneous

- Do not add nations to the bookmarks screen. Leads do that after merge.
- Add the `Changelog.txt` entry before review.
- Drop cosmetic tags that no longer apply.
- A new tag needs an OOB, name lists, political structure, starting laws, and a starting
  leader. Name lists: `namelist-reference.md`.

## Generals and admirals

- Generals: `ROUND(units / 15) + 1 + IsMajor + IsInFaction + IsNATO`.
- Field marshals: `ROUND(generals / 3)`. Admirals: `ROUND(ships / 15)`.
- Skill level by region: 1-2 civil war factions, 2-3 Africa, 3-4 Middle East and Asia,
  4-5 Eastern Europe and South America, 5-6 Western countries.
- Skill points: `(level - 1) * 3 + 4`.
- Portraits: large 156x210, small 38x51.
- Always include army, navy, and air chiefs, even without an air force.
