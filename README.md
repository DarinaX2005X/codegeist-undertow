<picture>
  <source media="(max-width: 640px)" srcset="docs/readme/narrow.svg">
  <img src="docs/readme/cover.svg" width="100%" alt="Undertow — Will this fix pay for itself? Test the numbers in Jira.">
</picture>

<p align="center">
Undertow helps engineering leads decide which recurring Jira problems deserve a sprint. It separates time spent on fixes from an estimate of extra effort on features. Inspect the issues, price a repair and see how much time it needs to save. After delivery, check whether the team earned those hours back.
</p>

<p align="center">
  <img src="docs/readme/jira.svg" alt="Jira"> <img src="docs/readme/forge.svg" alt="Forge SQL"> <img src="docs/readme/conf.svg" alt="Confluence"> <img src="docs/readme/rovo.svg" alt="Rovo and MCP"> <img src="docs/readme/ts.svg" alt="TypeScript">
</p>
<p align="center">
  <a href="#try-the-sample">Try the sample</a> · <a href="#check-a-finished-fix">Results</a> · <a href="#how-the-numbers-work">Calculations</a> · <a href="#run-locally">Local setup</a> · <a href="#install-on-forge">Forge</a> · <a href="#verify-the-app">Verification</a>
</p>

![Quayside sample showing nine areas on a rework map and a 13-week Payments forecast at 50% recovery](docs/readme/map.png)

## Try the sample

Open **Jira → Apps → Undertow** on a site where the app is installed, or [start the local preview](#run-locally). Choose **Sample: Quayside** and **Last 90 days**. The synthetic history moves with the calendar. The examples below use the window ending December 15, 2026. Exploring and copying a proposal leaves Jira unchanged.

1. Select **Payments**. Switch between **Fixes** and **Feature gap**. Of the 281.9 h combined, 145.8 h went to fixes and an estimated 136.1 h reflects a difference in feature effort. The darker contours help locate peaks. Only the labelled areas represent measurements.
2. Select **Inspect 22 issues**. Open **Feature delays** to see which features contribute to the estimate. Trace the other 145.8 h to bugs and incidents. Worklogs account for 81% of the combined hours in this example.
3. Move **Potential time recovered** from 50% to 11%. A proposed 62 h fix changes from **40.7 h ahead** to **39.4 h short** by week 13. At the lower rate, the team should cut scope or gather stronger evidence before committing.
4. Choose **Build the case**. Open a story to inspect the issue keys. Change its estimate, choose a review window and press **Copy proposal**. This copies the selected scenario. The full comparison target remains the reference for the Jira epic.

<p align="center">
  <a href="docs/readme/issues.png"><img width="49%" src="docs/readme/issues.png" alt="Payments by category with three contributing issues for the feature gap"></a>
  <a href="docs/readme/proposal.png"><img width="49%" src="docs/readme/proposal.png" alt="Four editable stories add up to 62 hours with a 7.8-week break-even forecast"></a><br>
  <sub>Inspect the issues behind a category, then change a story estimate to test the plan.</sub>
</p>

## Check a finished fix

Open **Cases → Checkout**. The sample team spent 170.5 h on CHK-887. After completion, the share of hours going to fixes and slower features fell by 67%, yet estimated savings covered only 9% of the cost. Another 155 h would be needed to break even. Undertow keeps the result open.

![Checkout after eight weeks, showing 15.5 hours recovered against 170.5 hours invested](docs/readme/checkout.png)

## How the numbers work

The [calculation engine](app/src/engine) is deterministic. Sample and synced histories use the same rules.

| Measure | Rule |
| --- | --- |
| Effort | Prefer Jira worklogs. Where absent, estimate weekday time in progress, share overlapping time across an assignee’s active issues and cap each continuous stretch at ten working days. |
| Fixes | Count bugs, incidents and reopened work. Split credit across areas and round contributions together to preserve totals to 0.1 h. |
| Feature gap | Compare median effort on finished features with the median elsewhere, using effort per point when coverage allows it. Require at least five local features, a comparison group and a bootstrap interval clearly above parity. Feature mix can explain part of the difference. |
| Weekly opportunity | Apply the difference between this area's combined share and the median share elsewhere to its workload. A starting story estimate uses typical feature effort elsewhere. Both the target and the cost are assumptions. |
| Quarter | Multiply potential weekly savings by 13 and the chosen recovery fraction, then subtract the cost. For Payments, 15.8 h × 13 × 50% − 62 h = **40.7 h ahead**. Break-even takes about 7.8 weeks. |
| Follow-up | Compare baseline weeks with 4, 6, 8 or 12 full weeks after completion. A positive verdict needs a fall of at least 20%, a one-sided permutation test with p < 0.1, activity within 40% of baseline, sufficient observations and savings covering the cost. Use planned cost if actual hours are unavailable. |

The [follow-up calculation](app/src/engine/verdict.ts) estimates hours recovered against baseline share at the workload actually observed. It tracks savings for up to a year. The comparison cannot establish causation.

## Run locally

Use Node.js 22 and npm. Local checks used Node 22.23.5 and npm 10.9.9 on Windows. Keep the sibling [kit](kit) directory beside [app](app) so Vite can load shared components and the bundled Archivo font.

~~~sh
cd app
npm ci
npm run dev:main
~~~

Open [the sample map](http://127.0.0.1:5301/#/?dataset=sample&period=last-90d) or [the quick tour](http://127.0.0.1:5301/#/start?dataset=sample&period=last-90d). No credentials are needed. The local adapter simulates Jira, Confluence and Forge persistence. Reload to reset its in-memory records.

To inspect either embedded view with the local sample, start its own server in a second terminal from **app/**. The local harness replaces the host, so links into Jira still need a real installation.

| Preview | Command | Local URL |
| --- | --- | --- |
| [Jira issue panel](docs/readme/jira-panel.png) | `npx vite --config static/issue/vite.config.ts --port 5357` | [Payments issue](http://127.0.0.1:5357/) |
| [Confluence case macro](docs/readme/confluence-macro.png) | `npx vite --config static/macro/vite.config.ts --port 5358` | [Checkout verdict](http://127.0.0.1:5358/) |

## Install on Forge

Use an Atlassian developer account and a Jira Cloud test site where you can install apps. Confluence is optional. From **app/** in a private copy, use your own Forge registration. `forge register` replaces the app ID in [manifest.yml](app/manifest.yml). Skip registration for an existing app you already manage.

~~~sh
npm install --global @forge/cli
forge login
forge register
npm run build:ui
forge deploy -e development
forge install -e development -s example.atlassian.net -p jira
~~~

Replace `example.atlassian.net` with your site. Review requested scopes and connect Confluence if you want case pages. Open Undertow in Jira and grant access as the test user.

- **Your Jira** lets you select readable projects and preview the scope. Sync reads up to 5,000 recently updated issues. One private site analysis per installation belongs to the person who configures and syncs it. Browse permissions are rechecked. Other viewers can explore Quayside.
- **Sample import** is optional. A Jira administrator can confirm creation of a real sample project with 467 issues and 1,761 worklogs. Allow time for the queued import. The usual key is TIDE. To clean up, move the sample project to Jira trash in Undertow settings. Existing Undertow cases remain.
- **Create a case** on real or imported data only after reviewing the stories, permissions and destination. Choose a Jira epic alone or include a Confluence page. The resulting issues and page follow the target project's and space's permissions. Review any sensitive issue references before sharing.
- **Reviewer suggestions** use Teamwork Graph memberships for up to four visible assignees on ten contributing issues. Membership suggests whom to ask. The plan still works without graph access.

## Architecture

| Part | Responsibility |
| --- | --- |
| [Custom UI](app/static) | Jira global page, issue panel and Confluence case macro share React components. |
| [Resolvers](app/src/resolvers) and [storage](app/src/storage) | Validate viewer and scope, separate sample and site data, keep history in Forge SQL and settings and job state in Forge KVS. |
| [Jobs](app/src/jobs) | Queue imports, syncs and case creation. Weekly checks update the evidence for completed work. |
| [Rovo and MCP actions](app/src/actions) | [Eight tools](app/src/agent/mcp-session.md) expose calculations, issue comparisons, a note draft, case previews and follow-up. Jira creation requires review in the app. Access depends on site configuration and user consent. |

## Verify the app

Run these commands in **app/**. The full check uses the Forge CLI for manifest validation.

| Command | Coverage |
| --- | --- |
| `npm test` | Engine, adapters, permissions, queues, case creation, actions and installation safeguards. |
| `npm run check` | TypeScript, all tests, reproducible sample, three UI builds and manifest checks. |
| `npm run judge` | Full check followed by the optional protected development self-check. |

For the last command only, copy [.env.example](app/.env.example) to `app/.env.local`. Supply the installation's self-check web trigger URL and a private key matching the encrypted development variable `UNDERTOW_SELFCHECK_KEY`. Keep that file out of version control. The diagnostic checks migrations, registered routes and actions, and reference results across sample periods. It returns only a [static Forge status](https://developer.atlassian.com/platform/forge/manifest-reference/modules/web-trigger/). Leave it disabled in production.

For an end-to-end acceptance run, verify the sample journey above, then use a disposable test project to check the authenticated sync, epic, Confluence permissions, Rovo or MCP client and team visibility. These depend on the installed site's permissions and cannot be established by the local adapter or the diagnostic.
