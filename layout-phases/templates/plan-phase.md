### Phase {{nn}} — {{title}}

**Surface:** {{L1/L2/L3, component/page, project}}
**Scope:** {{what is included; what is explicitly excluded}}
**Write set:**
- `{{path}}`
**Read-only set:**
- `{{path}}` — read/import only, no edits
**Gate:**
- `visual_parity.py` для `source/figma/{{nn}}-{{slug}}.png` на 390/768/1366/1536
- `check.mjs` для селекторов `{{selectors}}`
- `git diff --name-only` не выходит за write set
- предыдущие фазы не изменились
**Baseline screenshot:** `.opencode/tasks/<slug>/baselines/{{nn}}-{{slug}}.png`
**Mockup:** `.opencode/tasks/<slug>/mockup/{{nn}}-{{slug}}/index.html`
**Dependencies:** {{none | phase ids}}
**Rollback:** revert коммита фазы; baseline предыдущих фаз не трогать
**Escalation:** {{what to do if a read-only file must change}}
