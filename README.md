<p>
<picture>
  <source media="(max-width: 640px)" srcset="docs/readme/narrow.svg">
  <img src="docs/readme/cover.svg" width="100%" alt="Undertow. Will this fix pay for itself? Test the numbers in Jira.">
</picture>
</p>

A team wants **62 hours** to fix Payments. **Undertow for Jira** traces that request back to the Jira issues, estimates how much time the fix could save and checks the result after release.

[Quick start](#test-the-payments-forecast) · [Demo 77 s](docs/demo.mp4) · [Gallery](docs/gallery) · [Forge](docs/guide.md#install-on-forge)

## Test the Payments forecast

Use Node.js 22 and npm from the repository root. The local sample needs no Atlassian credentials.

```sh
cd app
npm ci
npm run dev:main
```

Open [the Quayside map](http://127.0.0.1:5301/#/?dataset=sample&period=last-90d). On an installed site, choose **Jira → Apps → Undertow → Sample → Last 90 days**.

1. Choose **Payments → Inspect 22 issues**. Of the **281.9 h** shown, 145.8 h went to fixes. The other 136.1 h are an estimate of extra time spent on features.
2. Change **Expected recovery** from **50%** to **11%**. The 13-week forecast moves from **40.7 h ahead** to **39.4 h short**. Choose **Build the case** and edit one story to test a different cost.
3. Open **Cases → Checkout** to inspect a completed fix. The share of effort going to rework fell by 67%, but the team has recovered just **15.5 of 170.5 h** so far.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/readme/map.png">
  <img src="docs/readme/recovery.webp" width="100%" alt="Payments map, contributing issues, forecast at 11% recovery and a separate Checkout case.">
</picture>

<p align="center"><sub>Recorded in the local app with the Quayside sample. <a href="docs/readme/map.png">Open the still image</a></sub></p>

## Read the evidence

The forecast starts with a weekly opportunity of 15.8 h. At 50% recovery the calculation is `15.8 × 13 × 0.50 − 62 = 40.7 h`. The result depends on the recovery assumption. The follow-up compares observed work with a baseline and cannot establish causation.

| Question | Implementation | Check |
| --- | --- | --- |
| Where did the hours go? | [Work attribution](app/src/engine/attribution.ts) and [area map](app/src/engine/map.ts) | [Map tests](app/src/engine/__tests__/map.test.ts) |
| What would a fix cost? | [Story estimates and savings](app/src/engine/plan.ts) | [Case tests](app/src/engine/__tests__/case.test.ts) |
| What changed after release? | [Weekly job](app/src/jobs/weekly.ts) and [verdict](app/src/engine/verdict.ts) | [Reference results](app/src/engine/__fixtures__/sample-golden.json) |

Run `npm test` and `npm run sample:check` from `app/`. The [calculation guide](docs/guide.md#how-the-numbers-work) explains missing worklogs, comparison groups and thresholds.

## Connect Jira

The local sample simulates Jira, Confluence and storage. On Forge, a project sync reads Jira history. An approved case can create an epic, stories and a Confluence page. **Importing the optional dataset creates 467 real issues and 1,761 worklogs** on the selected site. Use a test site.

Built on [Atlassian Forge](app/manifest.yml) for Codegeist 2026 · [Setup and verification](docs/guide.md) · [Integration checks](docs/guide.md#integration-checks) · [Data handling and support](https://github.com/DarinaX2005X/forge-app-support/blob/main/Undertow.md)
