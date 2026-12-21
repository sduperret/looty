## Agent skills

### Issue tracker

Issues live in GitHub Issues (untypequicode/looty), via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five-label vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Design and themes

Looty has ten themes (light and dark each) and a fixed logo. Before any change to the interface (web, Android, site):

- Read `PRODUCT.md` (who Looty is for) and `DESIGN.md` (the theme system and its rules).
- Use theme tokens (`var(--bg)`, `var(--text)`, `var(--accent)`…), never hardcoded colours, in components. A theme only changes tokens, fonts, one signature and one short motion; layout, navigation and controls stay the same in every theme.
- Check the change in light and dark, and keep text at 4.5:1 contrast or more.
- Animate only real actions (≤ 400 ms), never on scroll or on render of existing items, and stop under `prefers-reduced-motion`.
- For visual design work (new screens, redesigns, polish, new themes), use the `/impeccable` skill; for marketing pages, also `/taste-skill:design-taste-frontend`.
