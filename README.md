# Savage Worlds Compatibility Package for Gravewright

![Savage Worlds Fan Product](assets/branding/savage-worlds-logo.png)

A free SWADE game system for Gravewright VTT: sheets for Wild Cards and Extras, blank item templates, Action Cards and roll automation. **0.2.1**.

[Português brasileiro](README.pt-BR.md) · [Download ZIP](https://github.com/Gravewright/Savage-Worlds-Compatibility-Package-for-Gravewright/releases/tag/v0.2.1) · [Release notes](RELEASE-0.2.1.md) · [Report an issue](https://github.com/Gravewright/Savage-Worlds-Compatibility-Package-for-Gravewright/issues)

You need the Savage Worlds rules to play. The package brings no rulebook text, settings, characters or catalogs: collections and descriptions start empty, and the table writes its own.

This game references the Savage Worlds game system, available from Pinnacle Entertainment Group at www.peginc.com. Savage Worlds and all associated logos and trademarks are copyrights of Pinnacle Entertainment Group. Used with permission. Pinnacle makes no representation or warranty as to the quality, viability, or suitability for purpose of this product.

## Requirements

| Component | Version |
| --- | --- |
| [Gravewright VTT](https://github.com/Gravewright/gravewright/releases) | **0.5.0 or newer** |
| [Translator](https://github.com/Gravewright/translator), for Portuguese or Spanish | **0.1.8 or newer** |

## Install

1. The host owner opens **Systems → Install system** and installs **Savage Worlds Compatibility Package for Gravewright** from the Marketplace.
2. Create a table with the system. In an existing table, select the version in **Settings → Extensions** and reload the open pages.
3. The first time the GM opens the table, **Set up the table** asks for the Action deck and the table rules. **Finish** saves both.
4. For Portuguese or Spanish, turn on Translator in the table. Each user chooses the language in **Settings → Preferences**.

To install from a file, download the ZIP from the [release](https://github.com/Gravewright/Savage-Worlds-Compatibility-Package-for-Gravewright/releases/tag/v0.2.1), check its SHA-256 and use **Systems → Install system → Install from ZIP**.

## Table setup

The same window is always available to the GM in **Settings → System → Customize**.

- **Action deck:** Ivory Classic, Gravewright Dark or Adventure Engraving, each with 52 cards, two Jokers and a back. Another deck of the table can be used instead.
- **Table rules:** Power Points, wounds capped per hit, Bennies for Jokers, wounds reducing Pace, encumbrance penalties, and the name and visibility of the currency.
- **About:** the logo and the permission notice.

Players can see the options and the cards. A character can have its own exceptions to the table rules.

A deck made in **Your hand → Decks** needs 52 cards and two Jokers with an image and a name such as `A ♠`, `K ♥`, `★ 1` and `★ 2`.

## Sheets

- **Wild Card:** Main, Equipment, Features, Powers and Notes tabs. The banner shows the character's portrait. Attributes are in one row, skills are on the main tab and favorites come first.
- **Extra:** everything on one page.
- **Items:** thirteen types, each with its own sheet: weapon, armor, equipment, consumable, vehicle, arcane device, skill, Edge, Hindrance, ancestry, racial feature, power and effect.
- **Play and edit:** a sheet opens ready to play. **Edit mode** shows the fields and the settings. **Read**, in the **⋮** menu of a line, shows the full text.
- **Sources of a value:** hover Parry, Toughness, Pace, an attribute or a skill to see where the number comes from.
- **Character settings:** Wild Die, Size, wounds, Pace, load, initiative, exceptions and advances.

Parry, Toughness, armor, Pace, load and Rank are calculated. A value set by hand always wins. Older sheets with typed totals keep them until **Calculate derived values** is turned on.

## Merchants and treasure

Buying, selling, taking loot and splitting money on the table change the sheet of a Wild Card or Extra: the currency and the **Equipment** tab. The price is the **Cost** of the item, in the table's currency. The money must be a number.

## Rolls

- Aces, Wild Die, untrained and opposed rolls, successes, raises, Critical Failures and Benny rerolls.
- Wounds, Fatigue, conditions, load and multi-actions add their penalties.
- Melee weapons use Fighting, thrown weapons use Athletics and other ranged weapons use Shooting.
- Damage compares Toughness and armor, and offers Soak before the wounds are applied.
- Powers have a pool for each Arcane Background, with activation, shorting, maintenance, duration and rest.

## Combat

- **Action Cards:** each combatant shows the whole card, with its value beside it. Click or tap to enlarge it.
- **Turn order:** suits, groups, Hold, extra cards for a Benny, and the Joker bonus.
- **Rounds:** the GM deals the cards and confirms **Begin round** after the extra draws. **Pause** keeps the cards, the round and the turn.
- **Bennies:** a pool for the GM, which can give one to an NPC or Extra without any.
- **Durations:** configured effects count down as turns pass. Going back does not undo what was already resolved.
- **What players see:** hidden combatants stay with the GM. Only the GM changes the combat.

Changing the deck of a fight requires ending it. Nothing runs after everyone closes the table.

## Problems

| Symptom | Check |
| --- | --- |
| Combat does not start | A combatant in the scene and a deck chosen in **Customize** |
| The deck stopped halfway | **Finish** again: it continues from the last card |
| The interface stays in English | Translator on in the table and the language in **Preferences** |
| A turn stopped halfway | **Finish**, in the turn order |
| An older table has the Server Rules module | **Customize → About → Previous installation** |

In an [issue report](https://github.com/Gravewright/Savage-Worlds-Compatibility-Package-for-Gravewright/issues), include the versions of the VTT, the system and Translator, and the steps. Remove personal data from logs.

## Develop

Requires **Node.js 24**, **Python 3.14+**, [uv](https://docs.astral.sh/uv/) and a separate, unchanged checkout of **VTT 0.5.0**. There are no npm dependencies.

```sh
git clone --branch v0.5.0 --depth 1 https://github.com/Gravewright/gravewright.git ../gravewright
export GRAVEWRIGHT_TEST_HOST_ROOT="$(realpath ../gravewright)"
uv sync --project "$GRAVEWRIGHT_TEST_HOST_ROOT" --locked
npm test
node --test scripts/cards/test_decks.mjs
python scripts/build.py
python scripts/validate_package.py
python -m unittest discover -s tests -p test_package.py
"$GRAVEWRIGHT_TEST_HOST_ROOT/.venv/bin/python" tests/run_host_tests.py
```

- `scripts/build.py` generates one ZIP with its SHA-256 in `dist/`. Python code, tools and tests stay out of it.
- Interface text lives in `locales/`. The three catalogs need the same keys and placeholders, such as `{count}`.
- The browser tests in `tests/` and `tests/e2e/` create disposable tables. Never point them at a real one. `tests/e2e/layout.py` opens every sheet, item and window in three languages, on desktop and phone.
- `server/` is an archived reference and is not part of the system.

## Licenses

The code and the original artwork are [MIT](LICENSE.md). That license does not cover the Savage Worlds name, its trademarks or the logo, which is the unchanged file supplied for use with permission. The fonts are under the SIL Open Font License. See [NOTICE.md](NOTICE.md).
