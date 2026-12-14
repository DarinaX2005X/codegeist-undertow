// What the case says, as documents: the epic and story descriptions (Jira) and the case page (Confluence).
// Pure: the same case, area and links give the same document. Every figure comes from the plan and the engine's area
// result; the sentences are fixed here. Wording follows the product: hours first, "estimate" where it applies,
// "correlates" and "likely", never "caused".
import { periodRange } from '../engine/period';
import type { AreaResult, CaseStory, FeatureTax, Measure, PeriodInfo, Receipt, ReworkCase } from '../engine/types';
import { fmtHours, fmtPct, weightPhrase } from '../engine/util';
import { featureSentence, measureBasis, moneyPhrase, weeks, weeksRange } from '../actions/text';
import { bullets, doc, em, expand, forgeMacro, h, jiraIssuesMacro, link, p, panel, strong, table, text, type AdfDoc, type AdfNode, type Cell, type Inline } from './adf';

export const CASE_LABEL_PREFIX = 'undertow-case-';
/** The Jira entity property on the epic: which case it belongs to. */
export const CASE_PROPERTY = 'undertow.case';
export const MACRO_KEY = 'undertow-case';
const RECEIPT_ROWS = 20;
const LINKED_PER_STORY = 5;
const FEATURE_ROWS = 8;

/** A label that finds this case's issues again by JQL, whatever happened to the saved progress. */
export function caseLabel(caseId: string): string {
  const safe = caseId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60);
  return `${CASE_LABEL_PREFIX}${safe}`;
}

export interface CaseLinks {
  /** `https://acme.atlassian.net`, no trailing slash. */
  siteUrl: string;
}

export const browseUrl = (siteUrl: string, key: string): string => `${siteUrl.replace(/\/+$/, '')}/browse/${key}`;
const issue = (siteUrl: string, key: string): Inline => link(key, browseUrl(siteUrl, key));

function periodWords(period: Pick<PeriodInfo, 'key' | 'label'>): string {
  return period.key.startsWith('last-') ? period.label.toLowerCase() : period.label;
}

export function caseTitle(row: ReworkCase): string {
  const period = periodRange(row.plan.periodKey, row.createdAt);
  return `Rework case: ${row.areaName}, ${periodWords(period)}`;
}

export function epicSummary(row: ReworkCase): string {
  const s = row.plan.savingsPerWeek.mid;
  return `Rework ${row.areaName}: win back about ${fmtHours(s)} a week`;
}

const money = (hours: number, row: ReworkCase): string | undefined => (row.plan.money ? moneyPhrase(hours, row.plan.money.rate, row.plan.money.currency) : undefined);

/** The sentence a VP reads first: the loss, the cost, the payback. */
export function caseLead(row: ReworkCase, area: AreaResult, period: Pick<PeriodInfo, 'key' | 'label'>): string {
  const plan = row.plan;
  const lost = `${row.areaName} lost ${fmtHours(area.leak.hours)} to bugs, incidents, reopened work and slower features in the ${periodWords(period)} (${measureBasis(area.leak)}).`;
  const back = plan.paybackWeeks
    ? ` Reworking it takes about ${fmtHours(plan.costHours)}, wins back about ${fmtHours(plan.savingsPerWeek.mid)} a week and pays for itself in ${weeksRange(plan.paybackWeeks)}.`
    : '';
  const m = money(area.leak.hours, row);
  const mc = money(plan.costHours, row);
  const cash = m && mc && plan.money ? ` At ${plan.money.rate} ${plan.money.currency} an hour the loss is ${m} and the rework costs ${mc}.` : '';
  return lost + back + cash;
}

// ---------- the epic and its stories ----------

function checkSentence(row: ReworkCase): string {
  return `Undertow checks the result ${weeks(row.plan.afterWindowWeeks)} after this epic is marked Done. It compares the weekly share of hours ${row.areaName} loses to bugs, incidents, reopened work and slower features with the ${row.baseline.weeks.length} weeks saved when the case was built, and says plainly whether the share fell.`;
}

export function epicDescription(row: ReworkCase, opts: { siteUrl: string; pageUrl?: string; stories?: { key: string; title: string }[] }): AdfDoc {
  const plan = row.plan;
  const period = periodRange(plan.periodKey, row.createdAt);
  const items: Inline[][] = [
    [strong('Lost: '), `${fmtHours(row.baseline.weeks.reduce((s, w) => s + w.leak, 0))} of leak in the weeks before this case; the case page has the issues behind every figure.`],
    [strong('Rework: '), `${plan.stories.length} ${plan.stories.length === 1 ? 'story' : 'stories'}, planned at ${fmtHours(plan.costHours)}.`],
  ];
  if (plan.paybackWeeks) {
    items.push([strong('Payback: '), `about ${fmtHours(plan.savingsPerWeek.mid)} a week back (likely ${fmtHours(plan.savingsPerWeek.low)} to ${fmtHours(plan.savingsPerWeek.high)}), paid back in ${weeksRange(plan.paybackWeeks)}.`]);
  }
  items.push([strong('Target: '), `bring the share of hours lost in ${row.areaName} from ${fmtPct(plan.currentShare)} to ${fmtPct(plan.targetShare)}, the median of the other areas.`]);
  items.push([strong('Check: '), checkSentence(row)]);
  const blocks: AdfNode[] = [
    p(`Rework case for ${row.areaName}, built by Undertow from the ${periodWords(period)}. Each story below lists the issues it comes from and links to them.`),
    bullets(items),
  ];
  if (opts.pageUrl) blocks.push(p(strong('Case page: '), link(caseTitle(row), opts.pageUrl)));
  blocks.push(p(em(`Undertow case ${row.caseId}. The numbers correlate with how the area behaved; they do not say what caused it.`)));
  return doc(...blocks);
}

function receiptRows(siteUrl: string, receipts: readonly Receipt[]): Cell[][] {
  return receipts.map((r) => [[issue(siteUrl, r.issueKey)], r.summary, `${weightPhrase(r.weight, r.hours)}${r.hoursSource === 'estimate' ? ' (estimate)' : ''}`, r.reason]);
}

export function storyDescription(row: ReworkCase, story: CaseStory, opts: { siteUrl: string; epicKey: string }): AdfDoc {
  const shown = story.receipts.slice(0, 15);
  const blocks: AdfNode[] = [
    p(`Part of the rework of ${row.areaName} (epic `, issue(opts.siteUrl, opts.epicKey), `). These ${story.receipts.length === 1 ? 'issue' : `${story.receipts.length} issues`} cost ${fmtHours(story.receipts.reduce((s, r) => s + r.contribution, 0))} in ${periodWords(periodRange(row.plan.periodKey, row.createdAt))}:`),
    table(['Issue', 'Summary', 'Hours counted', 'Why it counts'], receiptRows(opts.siteUrl, shown)),
  ];
  if (story.receipts.length > shown.length) blocks.push(p(`And ${story.receipts.length - shown.length} more with smaller shares; the case page lists the heaviest.`));
  blocks.push(p(strong('Planned effort: '), `${fmtHours(story.costHours)}. ${story.costReason}.`));
  return doc(...blocks);
}

// ---------- the page ----------

export interface PageStory {
  /** Jira key of the story created for this plan story. */
  key: string;
  story: CaseStory;
}

export interface PageInput {
  row: ReworkCase;
  area: AreaResult;
  siteUrl: string;
  epicKey: string;
  stories: readonly PageStory[];
  /** The app's id and environment id, to place the live macro. Without them the page says where the verdict lives instead. */
  macro?: { appId: string; envId: string };
  /** Date the page was built, YYYY-MM-DD. */
  builtOn: string;
}

function kindRow(label: string, m: Measure): Cell[] {
  const issues = m.receipts.filter((r) => r.contribution > 0).length;
  return [label, String(issues), m.hours > 0 ? fmtHours(m.hours) : '0 h', m.hours > 0 ? measureBasis(m) : 'none in this period'];
}

function featureLines(area: AreaResult, ft: FeatureTax): AdfNode[] {
  const out: AdfNode[] = [p(featureSentence(area.area.name, ft, 'long'))];
  if (ft.status !== 'too_few' && ft.medianHours !== undefined && ft.medianHoursRest !== undefined) {
    const unit = ft.perPoint ? ' per story point' : '';
    out.push(p(`Median finished feature: ${fmtHours(ft.medianHours)}${unit} here, ${fmtHours(ft.medianHoursRest)}${unit} in the rest of the product.`));
  }
  return out;
}

export function casePage(input: PageInput): { title: string; adf: AdfDoc } {
  const { row, area, siteUrl, epicKey } = input;
  const plan = row.plan;
  const period = periodRange(plan.periodKey, row.createdAt);
  const when = `${period.from.slice(0, 10)} to ${period.to.slice(0, 10)}`;
  const blocks: AdfNode[] = [];

  blocks.push(panel('info', p(caseLead(row, area, period))));

  // 1. the problem in hours
  blocks.push(h(2, 'The problem in hours'));
  blocks.push(
    p(`Hours between ${when}. They come from worklogs where the issue has them and from time in progress where it does not; estimates are marked.`),
  );
  const rows: Cell[][] = [
    kindRow('Bugs', area.unplanned.bugs),
    kindRow('Incidents', area.unplanned.incidents),
    kindRow('Reopened work', area.unplanned.reopened),
    kindRow('Slower features (feature tax)', area.featureTax.excess),
    [[strong('Total lost')], [strong(String(area.leak.receipts.filter((r) => r.contribution > 0).length))], [strong(fmtHours(area.leak.hours))], measureBasis(area.leak)],
  ];
  blocks.push(table(['Kind', 'Issues', 'Hours', 'Basis'], rows));
  blocks.push(p(`All hours worked in ${row.areaName} in this period: ${fmtHours(area.allHours)}, so ${fmtPct(area.leakShare)} of them were lost.${area.invested.hours > 0 ? ` Debt work already invested, not counted as a loss: ${fmtHours(area.invested.hours)}.` : ''}`));
  const lost = money(area.leak.hours, row);
  if (plan.money && lost) blocks.push(p(`At ${plan.money.rate} ${plan.money.currency} an hour the loss is ${lost}.`));

  // 2. the receipts
  const receipts = area.leak.receipts.filter((r) => r.contribution > 0);
  blocks.push(h(2, 'The issues behind the hours'));
  blocks.push(p(`Every figure above is the sum of these issues, heaviest first. A shared issue counts for the part that belongs to ${row.areaName}.`));
  blocks.push(table(['Issue', 'Summary', 'Hours counted', 'Why it counts'], receiptRows(siteUrl, receipts.slice(0, RECEIPT_ROWS))));
  if (receipts.length > RECEIPT_ROWS) blocks.push(p(`${receipts.length - RECEIPT_ROWS} more issues with smaller shares make up the rest; Undertow lists all of them for this area.`));

  // 3. the feature tax
  blocks.push(h(2, 'Why features here take longer'));
  blocks.push(...featureLines(area, area.featureTax));
  const featureReceipts = area.featureTax.excess.receipts.filter((r) => r.contribution > 0).slice(0, FEATURE_ROWS);
  if (featureReceipts.length) blocks.push(table(['Feature', 'Summary', 'Hours counted', 'Why it counts'], receiptRows(siteUrl, featureReceipts)));

  // 4. the plan
  blocks.push(h(2, 'The plan'));
  blocks.push(p(`The epic `, issue(siteUrl, epicKey), ` holds ${input.stories.length} ${input.stories.length === 1 ? 'story' : 'stories'}. Each is sized like an ordinary finished feature elsewhere in the product, and each lists the issues it comes from.`));
  blocks.push(
    table(
      ['Story', 'Planned', 'Why this size', 'Issues it comes from'],
      input.stories.map((s): Cell[] => {
        const shown = s.story.receipts.slice(0, LINKED_PER_STORY);
        const items: Inline[] = [];
        shown.forEach((r, i) => {
          if (i) items.push(', ');
          items.push(issue(siteUrl, r.issueKey), ` (${fmtHours(r.contribution)})`);
        });
        if (s.story.receipts.length > shown.length) items.push(` and ${s.story.receipts.length - shown.length} more`);
        return [[issue(siteUrl, s.key), ` ${s.story.title}`], fmtHours(s.story.costHours), s.story.costReason, items];
      }),
    ),
  );

  // 5. payback
  blocks.push(h(2, 'Payback'));
  if (plan.paybackWeeks) {
    blocks.push(
      p(
        `The stories cost ${fmtHours(plan.costHours)} together. The target is to bring the share of hours lost in ${row.areaName} from ${fmtPct(plan.currentShare)} to ${fmtPct(plan.targetShare)}, the median of the other areas. At the hours worked here that wins back about ${fmtHours(plan.savingsPerWeek.mid)} a week (likely ${fmtHours(plan.savingsPerWeek.low)} to ${fmtHours(plan.savingsPerWeek.high)}), so the rework pays back in ${weeksRange(plan.paybackWeeks)}.`,
      ),
    );
    const mc = money(plan.costHours, row);
    if (plan.money && mc) blocks.push(p(`At ${plan.money.rate} ${plan.money.currency} an hour the rework costs ${mc}.`));
  }

  // 6. how and when it is checked
  blocks.push(h(2, 'How and when it will be checked'));
  blocks.push(p(checkSentence(row)));
  blocks.push(
    p(
      `The verdict is told in engineering hours: how many hours came back against the hours the rework cost. It says the rework paid off only when the share fell by at least 20% and the fall is unlikely to be chance; otherwise it says it is too early to tell or that the share did not fall. Undertow compares what happened after the rework with what happened before. It reports what correlates with the rework and does not claim the rework was the cause.`,
    ),
  );

  // 7. the stories listed live by Jira, and the live verdict
  blocks.push(h(2, 'The stories in Jira'));
  blocks.push(jiraIssuesMacro(`parent = ${epicKey} ORDER BY key ASC`, 'key,summary,status,assignee', `undertow-stories-${row.caseId.slice(-12)}`));
  blocks.push(h(2, 'Where it stands now'));
  if (input.macro) {
    blocks.push(
      forgeMacro({ ...input.macro, moduleKey: MACRO_KEY, title: 'Undertow case', config: { caseId: row.caseId }, localId: `undertow-case-${row.caseId.slice(-12)}` }),
    );
  } else {
    blocks.push(p('Undertow shows the live verdict for this case in its own page in Jira, under Cases.'));
  }

  // 8. how the numbers were computed
  blocks.push(
    expand(
      'How these numbers were computed',
      p(`Period: ${when} (${period.label}).`),
      p('Hours of an issue come from its worklogs. An issue without worklogs gets an estimate from the time it spent in progress statuses: working days only, 8 hours a day, shared equally between one person’s parallel issues. Estimates are marked wherever they count.'),
      p('Bugs and incidents count all their hours. Other issues count the hours worked after they were reopened. Feature tax counts only when the range of the comparison with the rest of the product does not include 1.0×, and then only the median difference.'),
      p(`Stories are sized at the median of ordinary finished features elsewhere. The payback range comes from the 25th and 75th percentile of the weekly leak in the period. The weekly baseline of ${row.baseline.weeks.length} weeks is saved with this case and later syncs never change it.`),
    ),
  );
  blocks.push(p(em(`Built by Undertow on ${input.builtOn}. Case ${row.caseId}.`)));

  return { title: caseTitle(row), adf: doc(...blocks) };
}

export { text };
