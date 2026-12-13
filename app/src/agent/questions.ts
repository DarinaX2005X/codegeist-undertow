// The questions the product asks Rovo on the user's behalf: "Ask Undertow" on the area screen and on an issue.
// Plain strings, no Forge imports, so Custom UI frontends can import this file and open the chat with
// `rovo.open(openUndertow(prompt))` from @forge/bridge. Each question names the area or issue exactly as the data does,
// so the agent's action finds it by exact name.

export const AGENT = { agentName: 'Undertow', agentKey: 'undertow-agent' } as const;

/** Area names and issue keys come from Jira: keep them to one short printable line before they go into a sentence. */
function plain(s: string, max = 60): string {
  const t = s.replace(/[\u0000-\u001f\u007f"`<>{}]+/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max).trimEnd() : t;
}

const PERIODS: Record<string, string> = { 'last-30d': 'the last 30 days', 'last-90d': 'the last 90 days', 'last-180d': 'the last 180 days' };

/** Natural wording of a period key for a question; a quarter or a custom range is passed as its label. */
export function periodWords(key: string, label?: string): string {
  return PERIODS[key] ?? (label ? plain(label, 40) : 'the last 90 days');
}

export function areaQuestion(areaName: string, period = 'last-90d', periodLabel?: string): string {
  return `What is dangerous in ${plain(areaName)} in ${periodWords(period, periodLabel)}? Give me the hours, what they are made of and the heaviest issues.`;
}

export function whyQuestion(areaName: string, period = 'last-90d', periodLabel?: string): string {
  return `Why does ${plain(areaName)} cost so many hours in ${periodWords(period, periodLabel)}, and what should we fix first?`;
}

export function issueQuestion(issueKey: string): string {
  return `Have we had bugs like ${plain(issueKey, 30)} before? Show the closest past ones with their hours.`;
}

export function caseQuestion(areaName: string, period = 'last-90d', periodLabel?: string): string {
  return `Build the rework case for ${plain(areaName)} based on ${periodWords(period, periodLabel)}.`;
}

export function payoffQuestion(areaName?: string): string {
  return areaName ? `Did the rework in ${plain(areaName)} pay off?` : 'Did our earlier rework pay off?';
}

/** The payload for `rovo.open`. */
export function openUndertow(prompt: string): { agentName: string; agentKey: string; prompt: string } {
  return { ...AGENT, prompt };
}

/**
 * Conversation starters a manager would type, for the `rovo:agent` module in manifest.yml. They name no area, so they
 * work on any site and on the sample.
 */
export const CONVERSATION_STARTERS: readonly string[] = [
  'Where did we lose the most time in the last 90 days?',
  'What is dangerous in our costliest area, and what is it made of?',
  'Why do features in our slowest area take so long?',
  'Have we had bugs like the one I am about to fix?',
  'Build the rework case for the costliest area',
  'Did our earlier rework pay off?',
];
