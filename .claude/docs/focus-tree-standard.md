# Focus Tree Standard

The bar for every national focus tree. Ukraine (`05_ukraine.txt`) is the reference: its
focuses feed systems of their own, its forks lead to different play, and its AI knows
which path it is on. A tree that only pays out numbers is below the bar, however large it
is. Structure and field order live in `focus-tree-reference.md`, `AGENTS.md` and
`search-filters.md`. This file holds what a tree must contain.

Apply it when you create or rework a tree. A change must not move a tree further from a
number it already misses.

## Why Ukraine

- **Its focuses write a state that the tree reads back**: a political tension meter, a parliament with seats and its own screen. Most western trees only add numbers.
- **Ladders go both ways.** Corruption and the West-East rivalry climb and fall. A bad turn has a price and a way back.
- **Rewards call effects of its own**, not just a variable change, and unlock a wide space of decisions around the tree.
- **The AI plays a path.** One game rule sets flags, triggers read them, `ai_will_do` follows. The same gates never bind the player.

## How the rules are measured

All rules except the two review sections can be counted from the game files. The checker for
them is not built yet (Juliusicon/Millennium-Dawn#32); until then count by hand. Terms:

- **Tree**: the `focus` blocks of the tree's file under `common/national_focus/`.
- **Side**: a focus plus every focus that has it as a prerequisite, directly or through
  other focuses.
- **Fork**: a `mutually_exclusive` pair whose two focuses each have at least 5 further
  focuses on their side. Pairs with smaller sides are not forks.
- **Reward text**: the `completion_reward` without `log`, plus the bodies of
  `TAG_` scripted effects it calls (up to 3 levels) and of the country events it fires.
- **Kind**: one of the 11 reward kinds in the table below. A focus can have several.
- **Bump**: a focus with no kind. Treasury payment (`modify_treasury_effect`), political
  power, stability, war support, variable changes, tooltips and logs are not kinds. A
  focus without a reward counts as a bump.

| Kind                | Keywords in the reward text                                                                                                                                                                                         |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `idea`              | `add_ideas`, `add_idea`, `swap_ideas`, `add_timed_idea`                                                                                                                                                             |
| `dyn-modifier`      | `add_dynamic_modifier`                                                                                                                                                                                              |
| `building-resource` | `add_building_construction`, `add_extra_state_shared_building_slots`, `add_resource`, `instant_build`, scripted `one_`, `two_`, `three_random_*` building effects                                                   |
| `interest-group`    | `change_*_opinion` (for example `change_labour_unions_opinion`)                                                                                                                                                     |
| `party`             | `change_relative_party_popularity`, `party_popularity_increase`, `add_popularity`, `change_ruling_party_effect`, `drift_switch_change`                                                                              |
| `event`             | `country_event`, `news_event`                                                                                                                                                                                       |
| `decision`          | `unlock_decision_tooltip`, `unlock_decision_category_tooltip`, `activate_decision`, `activate_targeted_decision`, `activate_mission`                                                                                |
| `military-tech`     | `add_tech_bonus`, `add_equipment_to_stockpile`, `create_unit`, `create_equipment_variant`, `add_doctrine_cost_reduction`, `army_experience`, `add_mio_*`, `division_template`, `add_research_slot`                  |
| `diplomacy`         | `add_opinion_modifier`, `create_wargoal`, `change_influence_percentage`, `change_domestic_influence_percentage`, `give_guarantee`, `add_to_faction`, `diplomatic_relation`, `modify_europeanism*`, `create_faction` |
| `character`         | `add_trait`, `remove_trait`, `recruit_character`, `add_country_leader_role`, `add_advisor_role`, `promote_character`, `set_party_leader`                                                                            |
| `bespoke`           | the focus counts as own under `own-mechanic`                                                                                                                                                                        |

## Rules

Each rule has an id.

| Id                    | Section        | Number                                                                          |
| --------------------- | -------------- | ------------------------------------------------------------------------------- |
| `paths-min`           | 1 Play paths   | forks at least `max(3, focuses / 60)`                                           |
| `reward-kinds`        | 2 Rewards      | at least 8 of the 11 kinds, each in at least 5 % of focuses                     |
| `reward-share`        | 2 Rewards      | no kind in more than 50 % of focuses                                            |
| `reward-bump`         | 2 Rewards      | bump focuses at most 20 %                                                       |
| `reward-repeat`       | 2 Rewards      | no reward repeated verbatim more than 3 times                                   |
| `own-mechanic`        | 3 Own mechanic | at least 15 % of focuses are own                                                |
| `path-content`        | 4 Path content | at least 70 % of fork sides reach an event with 2 options or a decision         |
| `event-share`         | 4 Path content | at least 12.5 % of focuses fire a country event (one in 8)                      |
| `ai-path`             | 5 AI paths     | 100 % of fork sides read the path switch, and a `TAG_ai_behavior` rule exists   |
| `bad-choices-allowed` | 6 Bad choices  | 0 path switches outside an `is_ai = yes` branch                                 |
| `no-daily-loops`      | 7 Performance  | 0 violations                                                                    |
| `loc-english`         | 8 Localisation | 0 missing keys, 0 equal name and description, 90 % of descriptions at 60+ chars |

Sections 9 and 10 are review checks without a number.

### 1 Play paths (`paths-min`)

A tree offers different ways to play, not one line with cosmetic switches. Count the
forks as defined above. The minimum is the larger of 3 and one fork per 60 focuses
(Ukraine: 10 forks for 576 focuses, needs 9.6).

### 2 Rewards (`reward-kinds`, `reward-share`, `reward-bump`, `reward-repeat`)

Focuses pay out in many forms, and no single form carries the tree.

- `reward-kinds`: at least 8 of the 11 kinds, each present in at least 5 % of focuses.
  Ukraine has 8.
- `reward-share`: no kind in more than 50 % of focuses. Ukraine's largest is `idea`
  at 45 %.
- `reward-bump`: at most 20 % of focuses are bumps. A bump is fine as seasoning on a real
  reward. A focus that is only a bump is thin.
- `reward-repeat`: no reward block of two or more statements appears verbatim more than
  3 times. Count it without `log` and without the treasury payment pair.

### 3 Own mechanic (`own-mechanic`)

A tree owns at least one system that no other tree has, and its focuses feed it. A focus
is own when its reward does one of these:

- calls a scripted effect named `TAG_*` that is defined in `common/scripted_effects/`;
- adds a dynamic modifier named `TAG_*` that is defined in `common/dynamic_modifiers/`;
- unlocks a decision category named `TAG_*`.

Adding to a modifier variable never counts. At least 15 % of focuses are own (Ukraine
25 %). The system needs a reader: a decision, event, trigger or GUI that checks the state
the focuses write.

### 4 Path content (`path-content`, `event-share`)

A fork changes what the player does next, not only a number.

- `path-content`: at least 70 % of fork sides reach, within the side, an event with two
  or more options or a decision, category or mission. A decision counts when it is
  unlocked by the reward, by a called `TAG_` effect or event, or gated on
  `has_completed_focus` of a focus in the side. Ukraine reaches 75 %, not 100 %, because
  some sides only change ideas. New fork sides should still get one.
- `event-share`: at least one focus in 8 fires a country event.

### 5 AI paths (`ai-path`)

The AI must be able to walk each path. The tree has a `TAG_ai_behavior` rule in
`common/game_rules/`, validated by `tools/validation/validate_ai_path_rules.py`. Every side
of a counted fork has at least one focus whose `ai_will_do` reads a path switch: a
`TAG_*FOCUS_PATH` flag, a scripted trigger named `TAG_ai_*path*`, or the
`TAG_*ai_behavior` rule. Pattern: rule in `00_game_rules.txt`, flags in
`999_game_rules_on_actions.txt`, triggers in `99_TAG_scripted_triggers.txt`, weights in
`ai_will_do`. See `/country-ai-path`.

### 6 Bad choices stay allowed (`bad-choices-allowed`)

A player may pick a poor or historically wrong path. Path switches (`*_FOCUS_PATH`,
`TAG_ai_*path*`, `rule = TAG_*ai_behavior`) steer only the AI. They appear in `available`,
`allow_branch` and `bypass` only inside `if = { limit = { is_ai = yes } ... }`, with an
`else` branch that leaves the player free. Bad paths cost the player through the game,
for example a ladder that has to be climbed back, never through a lock. Balance still
applies: no path is worse in every way.

### 7 Performance (`no-daily-loops`)

A tree and what it unlocks add no steady load. Each of these is a violation:

- a statement in `on_daily_TAG` that is not inside an `if` with a `limit`;
- a scope iterator (`for_each_scope_loop`, `every_*`, `random_*`, `any_*`, `all_*`,
  opened with `{`) in `on_daily_TAG`;
- an event of the tree's events file that fires itself again in under 7 days, or with no
  `days` set;
- a decision in a `TAG_*` category whose `visible`, `available` or `target_trigger` uses
  `every_country`, `any_country` or `all_country` (and the `_other_` forms). Use the
  engine arrays in `performance-patterns.md`, "Engine arrays over `every_country`".

### 8 Localisation (`loc-english`)

Every focus has a name and a `_desc` in `localisation/english/`. The description differs
from the name and has at least 60 characters in at least 90 % of focuses. Text rules are
in `localisation-rules.md`.

### 9 Historical sources (review)

Every historical branch lists its sources in the issue or PR under "Sources": primary or
standard references, each with a date. `date >` and `date <` conditions follow real
dates. A reviewer rejects a branch that gives none.

### 10 Alternate history (review)

An alternate branch sits on its own side of a fork and says so in the player's text: its
`_desc` names the real event it departs from. Real branches and alternate branches are
not mixed on one side.

## Also review

These have no number.

- A fork differs in reward kind, not only in size. A fork whose sides add 0.02 and 0.01 of
  the same variable is a fake choice.
- Capstones deliver a new kind: a decision category, a released subject, a defining event
  or a bespoke idea, not a bigger number.
- Political forks route to their own ideas, mechanics or events, not only to a different
  popularity. A `generic`-named political focus id is a red flag.
- No focus text, reward block or event option is identical to one in another country's
  tree. Compare against the reference trees (Ukraine, Iran, Spain), not in isolation.
