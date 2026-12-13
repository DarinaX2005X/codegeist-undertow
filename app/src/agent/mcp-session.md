# Real session over MCP and in the Rovo chat (03.3.2)

For whoever runs it with Darina, after the tech lead has deployed and installed the app on the demo site. Nothing here can be done without her: the OAuth consent is hers in her browser, and the tools are switched on by a site admin.

## Before

1. Deployed and installed in Jira on `https://one-atlas-unqf.atlassian.net` (tech lead): `forge deploy -e development`, `forge install -e development -s one-atlas-unqf.atlassian.net -p jira`, run from PowerShell. The manifest has `rovo:mcp` key `undertow-mcp` with all eight tools and `rovo:agent` `undertow-agent`.
2. The data. Either the site is analysed (Undertow opened once, project TIDE synced), or it is not and every answer comes from the bundled Quayside sample and says so. Both are fine for the recording; the sample answer for Payments is the one the README shows.
3. A site admin turns the tools on: admin.atlassian.com > Apps > Sites > the site > Connected apps > Undertow > tools. All eight should be on, or at least `get_area_cost`, `list_hot_spots`, `explain_area`, `find_similar_bugs`, `log_debt_note`, `check_payoff`. `build_case` and `create_rework_epic` write to Jira, so switch them on only for the case recording.

## Claude Code

Endpoint: `https://mcp.atlassian.com/forge/83b97607-af6d-4ae5-a716-5d0103fad757` (the app id from `manifest.yml`).

```
claude mcp add --transport http undertow https://mcp.atlassian.com/forge/83b97607-af6d-4ae5-a716-5d0103fad757
```

Then in a Claude Code session type `/mcp`, choose `undertow`, choose Authenticate. A browser tab opens on auth.atlassian.com: Darina picks the site and accepts. Back in Claude Code `/mcp` shows `undertow` as connected with its tools.

Claude Desktop: Settings > Connectors > Add custom connector, name Undertow, the same URL, then the same consent.

## What to ask, and what a correct answer looks like

1. "What is dangerous in Payments?" Claude calls `get_area_cost`. The answer must carry the hours of the `summary` with the basis ("... from worklogs, the rest estimated from time in progress"), the three heaviest issue keys with hours, the feature tax with its range and feature count, and end with the Undertow link. On the sample it must say it is the Quayside sample product.
2. "Where did we lose the most time in the last 90 days?" gives `list_hot_spots`.
3. "Why is Payments so expensive?" gives `explain_area` (clusters, trend, notes).
4. "I lost 2 hours today in Payments because the refund retry queue reorders messages. Log it." gives `log_debt_note`. The reply says it logged 2 h against Payments. Open Undertow > Payments to see the note.
5. "Did our earlier rework pay off?" gives `check_payoff`: CHK-887 paid off, NTF-235 not clear (sample).
6. Only for the case recording: "Build the rework case for Payments" gives `build_case`, which confirms first, then creates the epic and the page; the answer carries the epic key and the page link.

## What to write down for the engineer

- Whether `payload.context.accountId` arrived on the MCP call (a note logged from Claude must show the right author in Undertow) and what `payload.context.moduleKey` held. `log_debt_note` marks a note as `mcp` when the module key contains "mcp" and as `rovo` otherwise; if the real key differs, the rule in `src/actions/handlers.ts` changes.
- The size of the longest answer. If Claude truncates, `RECEIPT_CAP` in `handlers.ts` is lowered.
- The exact link the answer ends with, and that it opens the area in Undertow.

## Rovo chat

In Jira, open Rovo chat, choose the agent Undertow, ask "What is dangerous in Payments?". The same numbers as in step 1 must come back. Check also the two entry points: "Ask Undertow" on the area screen and on an issue open the chat with a prepared question (`src/agent/questions.ts`).

## Recording

Screen recording of steps 1, 4 and 5 in Claude, then the Undertow area screen showing the logged note, and the same question in the Rovo chat. The README and the video use these.
