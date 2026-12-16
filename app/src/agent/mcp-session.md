# Check Undertow in Rovo or an MCP client

Use a development installation with no synced projects for a reproducible Quayside example. Once a site analysis exists, tools use that data and enforce its access controls. Choose questions about one of the selected areas instead.

## Connect

**Rovo.** In Jira, choose the Undertow agent in Rovo chat. A site with Rovo enabled and user access is required.

**MCP.** The [Forge Rovo MCP guide](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/) describes the per-site setup. A site or organization administrator selects Undertow in Atlassian Administration under **Apps → Sites → your site → Connected apps** and enables the tools intended for external clients.

Use the following URL for the app registration in this repository. If you registered a separate copy, substitute the UUID at the end of `app.id` in [the manifest](../../manifest.yml).

~~~text
https://mcp.atlassian.com/forge/83b97607-af6d-4ae5-a716-5d0103fad757
~~~

Add this remote HTTP server to your MCP client and complete Atlassian OAuth for the test site. Verify which tools are available before making a request. Only enable a client you trust to handle the selected site's issue data.

## Acceptance checks

Ask the same questions of the agent and client. Check that the dataset, time window, source of hours and issue keys match the app. The built-in Quayside example uses December 15, 2026 as its reference date. Imported Jira projects use the live calendar.

| Request | Expected behavior |
| --- | --- |
| Which areas cost the most over the last 90 days? | `list_hot_spots` ranks the areas. |
| What accounts for the total in Payments? | `get_area_cost` returns the worklog share, issues and the feature comparison. Check the basis against the map. |
| Why do these costs recur? | `explain_area` gives clusters, trend and available notes. |
| Find bugs similar to a retrying refund webhook. | `find_similar_bugs` provides candidate issues to review. |
| Draft a two-hour note about refund retries in Payments. | `log_debt_note` opens a private draft. It expires after 30 minutes unless saved in Undertow. |
| Propose a fix for Payments with a Confluence page. | `build_case` previews the scope and numbers. |
| Prepare just the Jira epic for Payments. | `create_rework_epic` previews an epic. Both creation paths require review in Undertow. |
| Has Checkout paid for itself? | `check_payoff` distinguishes a fall in the share of hours from recovery of the total cost. |

Opening an issue or area link should return the signed-in user to the appropriate Jira installation. Do not confirm sample import, save notes or approve a case unless you intend to write test data. This checklist describes expected behavior. The protected installation diagnostic only verifies handler registration, migrations and reference calculations.
