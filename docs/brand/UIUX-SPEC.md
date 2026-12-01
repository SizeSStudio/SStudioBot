# UnTread (`ut`) Client UI/UX Specification v2.0

> Implements [VISUAL-SPEC.md](./VISUAL-SPEC.md) (v1.1 `P3 素瓷靛水` Light / `深色 B 寒山银墨` Dark, tight concentric radii, ink-wash ambient texture, E3 logo) and [PRODUCT-BLUEPRINT.md](./PRODUCT-BLUEPRINT.md) (10 locked product decisions), deepened with desktop/mobile interaction craft benchmarked against `minimal.gallery`, `curated.design`, `godly.website`, Linear, Raycast, Granola, Things 3, and open-source local-first AI clients.
>
> **Interactive Prototype**: Open [`./ui-prototype/index.html`](./ui-prototype/index.html) in a modern browser. Try `⌘K` (Command Palette), `1–4` (Tab switching), `⌘\` (Right Context Rail toggle), `E` (Inline Diff Preview), interactive Lens filtering on `回看`, and the 4-stage Habit Loop Card on `自己`.

---

## 1. Core v2.0 Craft Upgrades

1. **Keyboard-First `⌘K` Command Palette** (Raycast / Linear DNA)
   - Native top-layer `<dialog closedby="any">` invoked via sidebar trigger or `⌘K` / `Ctrl+K`, supporting fuzzy search across tabs, approvals, context rail toggle, theme toggle, and settings.
2. **Collapsible Desktop Right Context Rail (`活页`, `⌘\`)** (Linear / Granola / Craft DNA)
   - 274px ambient context pane on desktop showing daily rhythm, active practice, and draft source citations in `对话`, and dynamically switching to full matter progress or dated habit-loop evidence when selecting cards in `办事` or `自己`. Collapses cleanly to 0px for distraction-free focus, and never clutters mobile (390px).
3. **Inline Diff Preview & Tactile Approval Hotkeys** (Superhuman / Granola DNA)
   - Approval cards support `A` (approve), `E` (inline strikethrough → shortened diff preview before confirming), and `S` (30-minute pause buffer to next morning).
4. **7-Day Yin-Yang Energy Rhythm Hairline + Interactive Lens Cross-Highlighter** (minimal.gallery / godly.website DNA)
   - Minimal 2-spline SVG rhythm card (`清明回养` bamboo-teal vs `拉扯消耗` warm amber) with clickable day markers, paired with clickable Lens filter chips (`全部 / 事实记录 / 精力节律 / 周六爻 / 你的原话`) that dynamically highlight matching timeline moments and soften non-matching items.
5. **Habit Loop 4-Stage Lifecycle Rail & Dated Evidence** (Things 3 DNA)
   - Visual `看见 — 愿改 — 送一程 — 放下` progress rail on each Habit Loop Card. Opting in (`认可，我想改`) advances the rail, flips the 3rd block from `耗在哪` to `你的新做法`, and activates situational light nudges.
6. **Native Top-Layer Settings Side-Sheet with Live Lens Wiring** (Jan / Cherry Studio DNA)
   - Disabling optional offline Lenses (e.g. `六爻日/周视角`) immediately hides their chips/rows across `对话` and `回看` without disrupting the core workflow.

---

## 2. Phase 1 Implementation Map (`clients/app/`)

| Prototype Module | Target Path in `clients/app/` | Scope |
| :--- | :--- | :--- |
| 4-Tab Bottom Bar | `clients/app/app/(tabs)/_layout.tsx` | Consolidate 6 tabs into `index`, `work`, `reflect`, `self` |
| 3-Pane Desktop Shell | `clients/app/src/ui/DesktopShell.tsx` | Slim sidebar + `⌘K` pill + collapsible Right Context Rail (`⌘\`) |
| Command Palette | `clients/app/src/ui/CommandPalette.tsx` (new) | Desktop keyboard-first fuzzy palette (`⌘K`) |
| Visual Tokens v1.1 | `clients/app/src/theme/*` | `P3 素瓷靛水` / `深色 B 寒山银墨`, deep slate-indigo dark user bubbles, specular top borders |
| Unified Approval Card | `clients/app/src/chat/ApprovalCard.tsx` | Outbound drafts + node permissions + inline diff preview + optional `功课轻提` |
| Rhythm & Cross-Check | `clients/app/src/reflect/RhythmWave.tsx`, `CrossCheckCard.tsx` (new) | 7-day hairline spline + interactive Lens filter & timeline highlight |
| Habit Loop Card | `clients/app/src/self/HabitLoopCard.tsx` (new) | 4-stage lifecycle rail + structured evidence + state machine |
| Settings & Lens Drawer | `clients/app/src/settings/SettingsDrawer.tsx` (new) | Waterline, live offline Lens toggles, opt-in channels, local/VPS & models |
