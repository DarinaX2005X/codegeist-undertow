<picture>
  <source media="(max-width: 640px)" srcset="docs/readme/narrow.svg">
  <img src="docs/readme/cover.svg" width="100%" alt="Undertow. Will this fix pay for itself? Test the numbers in Jira.">
</picture>

<p align="center">
Undertow maps the hours your team spends fixing recurring Jira problems. Check the issues behind each estimate, then test whether a repair could save more time than it costs. Turn the proposal into a Jira epic and see how much time the team earns back after delivery.
</p>

<p align="center">
  <img src="docs/readme/jira.svg" alt="Jira"> <img src="docs/readme/forge.svg" alt="Forge SQL"> <img src="docs/readme/conf.svg" alt="Confluence"> <img src="docs/readme/rovo.svg" alt="Rovo and MCP"> <img src="docs/readme/ts.svg" alt="TypeScript">
</p>
<p align="center">
  <a href="#try-the-sample">Try the sample</a> · <a href="#check-a-finished-fix">Results</a> · <a href="#how-the-numbers-work">Calculations</a> · <a href="#run-locally">Local setup</a> · <a href="#install-on-forge">Forge</a> · <a href="#verify-the-app">Verification</a>
</p>

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/readme/map.png">
  <img src="docs/readme/recovery.webp" width="100%" alt="Payments map, contributing issues, forecast at 11% recovery and a separate Checkout case.">
</picture>

<p align="center"><sub>Recorded in the local app with the Quayside sample. <a href="docs/readme/map.png">Open the still image</a></sub></p>

[Watch the Payments decision and Checkout follow-up](docs/demo.mp4) · 77 s · [Devpost gallery](docs/gallery)

On a Forge development installation with the built-in Quayside sample, an OAuth client called `check_payoff_development` for Checkout. The answer identified CHK-887 and 15.5 h recovered out of 170.5 h invested (9%). The team-membership sequence uses simulated responses.

### Production walkthrough

Use **Compare areas** to rank changes and **Try 31%** to reach the first whole percentage that pays for the original 62-hour proposal. The weekly forecast responds to edits. Only marked areas are observations. The surface between them is interpolated. In a separate live Rovo chat, Undertow identified CHK-887, the 9% payback and both eight-week windows.

Install on a Jira Cloud test site with a site administrator. Connect Confluence on the same site if needed. Use synthetic data for evaluation. [Data handling and support](https://github.com/DarinaX2005X/forge-app-support/blob/main/Undertow.md)

## Try the sample

Open **Jira → Apps → Undertow** or [start the local preview](#run-locally). Choose **Sample** and **Last 90 days**. The built-in Quayside example always ends on December 15, 2026. Connected Jira projects and imported samples use live dates. You can explore and copy a proposal without writing to Jira.

1. Select **Payments**. Switch from **All rework** to **Fixes** or **Est. feature gap** to see what makes up the 281.9 h total. Fixes account for 145.8 h. Extra effort on features accounts for an estimated 136.1 h.
2. Move **Expected recovery** from 50% to 11%. A 62 h repair goes from **40.7 h ahead** to **39.4 h short** by week 13. Open the break-even calculation to check the assumptions.
3. Select **Inspect 22 issues**. Choose **Feature delays** or **Bugs** to see the contributing Jira issues. Worklogs account for 81% of the combined hours.
4. Choose **Build the case**. Open a story, change its estimate and watch the break-even point move. Adjust the review window in the settings below the stories. **Copy proposal** uses your scenario. A Jira epic uses the full savings target.

<p align="center">
  <a href="docs/readme/issues.png"><img width="49%" src="docs/readme/issues.png" alt="Payments by category with three contributing issues for the feature gap"></a>
  <a href="docs/readme/proposal.png"><img width="49%" src="docs/readme/proposal.png" alt="Four editable stories add up to 62 hours with a 39.4 h shortfall at 11% recovery"></a><br>
  <sub>Inspect the issues behind a category, then change a story estimate to test the plan.</sub>
</p>

## Check a finished fix

Open **Cases → Checkout**. The sample team spent 170.5 h on CHK-887. After completion, the share of hours going to fixes and slower features fell by 67%, yet estimated savings covered only 9% of the cost. Another 155 h would be needed to break even. Open **Weekly comparison** for the evidence or **Epic CHK-887 and stories** for the original scope.

![Checkout after eight weeks, showing 15.5 hours recovered against 170.5 hours invested](docs/readme/checkout.png)

## How the numbers work

The [calculation engine](app/src/engine) applies the same rules to sample and synced histories. The map draws contours between areas to show relative depth. Only the labelled areas have measured or estimated values.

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

Open [the sample map](http://127.0.0.1:5301/#/?dataset=sample&period=last-90d) or [the quick tour](http://127.0.0.1:5301/#/start?dataset=sample&period=last-90d). No credentials are needed. The local adapter simulates Jira, Confluence and Forge storage. Reload to reset the simulated records. To refresh the capture, run [readme-media.py](app/scripts/readme-media.py) with Python Playwright and Chrome, then run the FFmpeg command it prints.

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

For the last command only, copy [.env.example](app/.env.example) to `app/.env.local`. Supply the installation's self-check web trigger URL and a private key matching the encrypted development variable `UNDERTOW_SELFCHECK_KEY`. Keep that file out of version control. The diagnostic checks migrations, registered routes and actions, and reference results across sample periods. It returns only a [static Forge status](https://developer.atlassian.com/platform/forge/manifest-reference/modules/web-trigger/). The production release omits the selfcheck webtrigger and its associated function from the deployment manifest.

For an end-to-end acceptance run, verify the sample journey above, then use a disposable test project to check the authenticated sync, epic, Confluence permissions, Rovo or MCP client and team visibility. These depend on the installed site's permissions and cannot be established by the local adapter or the diagnostic.
