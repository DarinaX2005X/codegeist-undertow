// The eight actions behind the Rovo agent and rovo:mcp. Each one: parse the untrusted input, load the dataset
// (the synced site, or the bundled sample, and say which), call the engine, build the answer and its sentence in code.
// Nothing here estimates, rounds on its own or asks a model: the engine's numbers go out as they are.
import type { ActionData, ActionKey, ActionResult, ErrorCode } from '../api/contract';
import { ACTION_LIMITS } from '../api/contract';
import { NO_AREA, clusterStories, computeMap, planCase, resolveAreas, similarIssues, verdict, verdictFor, NO_CASE_SENTENCE, EngineError } from '../engine';
import { hashHex, mean, round1, toMs } from '../engine/util';
import type { Area, AreaResult, CasePlan, DatasetId, DebtNote, MapResult, PeriodKey, Receipt, ReworkCase, Settings, Verdict } from '../engine/types';
import { loadSampleCases, loadSampleDebtNotes, anchorOf } from '../sample';
import * as input from './input';
import { basis, datasetLead, featureSentence, fmtHours, fmtPct, heaviest, joinList, measureBasis, moneyPhrase, partsOf, periodPhrase, sampleNote, shortSummary, syncNote, weeks, weeksRange } from './text';
import type { ActionDeps, ActionPayload, Bundle, Handlers } from './types';

const RECEIPT_CAP = 10;
const NOTE_RATE_PER_HOUR = 20;

interface Open {
  b: Bundle;
  accountId?: string;
  base: string;
  now: string;
}

function link(o: Pick<Open, 'base'>, areaId?: string, periodKey?: string): string {
  const path = areaId ? `${o.base}/area/${encodeURIComponent(areaId)}` : o.base;
  return periodKey ? `${path}?period=${encodeURIComponent(periodKey)}` : path;
}

function failure(o: Pick<Open, 'b' | 'base'> | undefined, code: ErrorCode, message: string, extra: { candidates?: string[]; areaId?: string; periodKey?: string } = {}): ActionResult<never> {
  return {
    ok: false,
    dataset: o?.b.dataset ?? 'sample',
    summary: message,
    openInUndertow: o ? link(o, extra.areaId, extra.periodKey) : '',
    error: { code, message, ...(extra.candidates ? { candidates: extra.candidates } : {}) },
  };
}

const accountIdOf = (payload: { context?: { accountId?: unknown } }): string | undefined => {
  const id = payload.context?.accountId;
  return typeof id === 'string' && /^[A-Za-z0-9:_-]{3,128}$/.test(id) ? id : undefined;
};

export function makeHandlers(deps: ActionDeps): Handlers {
  // ---------- shared steps ----------

  async function open(payload: { context?: { accountId?: unknown } }, needIdentity: boolean): Promise<{ ok: true; o: Open } | { ok: false; result: ActionResult<never> }> {
    const b = await deps.loadBundle();
    const base = await deps.appBase(b);
    const o: Open = { b, base, now: deps.now(), ...(accountIdOf(payload) ? { accountId: accountIdOf(payload) } : {}) };
    if ((needIdentity || b.dataset === 'site') && !o.accountId) {
      return { ok: false, result: failure(o, 'FORBIDDEN', 'Undertow could not tell who is asking, so it cannot answer. Ask again from Jira or from a signed-in client.') };
    }
    if (b.dataset === 'site' && o.accountId) {
      const denied = await deps.deniedProjects(o.accountId, b);
      if (denied.length) {
        return { ok: false, result: failure(o, 'FORBIDDEN', `This map covers projects you cannot open (${joinList(denied.slice(0, 5))}). Ask a Jira admin for access, or build your own scope in Undertow.`) };
      }
    }
    return { ok: true, o };
  }

  const settingsFor = (o: Open): Settings => o.b.settings;
  const mapOf = (o: Open, key: PeriodKey): MapResult => computeMap(o.b.facts, settingsFor(o), key, o.now, { dataset: o.b.dataset });

  function periodOf(o: Open, raw: unknown): { ok: true; key: PeriodKey } | { ok: false; result: ActionResult<never> } {
    const p = input.period(raw, o.b.settings.defaultPeriod, o.now);
    return p.ok ? { ok: true, key: p.value } : { ok: false, result: failure(o, 'INVALID_INPUT', p.message) };
  }

  function areaOf(o: Open, map: MapResult, raw: unknown, field = 'The area'): { ok: true; ar: AreaResult } | { ok: false; result: ActionResult<never> } {
    const t = input.text(raw, field, 120, true);
    if (!t.ok || t.value === undefined) return { ok: false, result: failure(o, 'INVALID_INPUT', t.ok ? `${field} is required.` : t.message, { periodKey: map.period.key }) };
    const m = input.matchArea(t.value, map.areas.map((a) => a.area));
    if (m.kind === 'one') {
      const ar = map.areas.find((a) => a.area.id === m.area.id);
      if (ar) return { ok: true, ar };
    }
    const names = (m.kind === 'many' ? m.candidates : map.areas.map((a) => a.area).filter((a) => a.id !== NO_AREA.id)).slice(0, 12).map((a) => a.name);
    if (m.kind === 'many') {
      return { ok: false, result: failure(o, 'AMBIGUOUS_AREA', `"${input.echo(t.value)}" fits more than one area: ${joinList(names)}. Say which one you mean.`, { candidates: names, periodKey: map.period.key }) };
    }
    const known = names.length ? ` The areas I know are ${joinList(names)}.` : ' There are no areas in this data yet.';
    return { ok: false, result: failure(o, 'AREA_NOT_FOUND', `There is no area called "${input.echo(t.value)}" in ${o.b.dataset === 'sample' ? 'the sample product' : 'your Jira'}.${known}`, { candidates: names, periodKey: map.period.key }) };
  }

  const realAreas = (map: MapResult): AreaResult[] => map.areas.filter((a) => a.area.id !== NO_AREA.id);
  const rankOf = (map: MapResult, id: string): { rank: number; of: number } => {
    const list = realAreas(map);
    return { rank: list.findIndex((a) => a.area.id === id) + 1, of: list.length };
  };

  /** Stored cases plus, on the sample, its two bundled past cases; verdicts always recomputed from the facts. */
  async function casesOf(o: Open): Promise<ReworkCase[]> {
    const stored = await deps.listCases(o.b.dataset);
    const bundled = o.b.dataset === 'sample' ? loadSampleCases(anchorOf(o.now)) : [];
    const seen = new Set(stored.map((c) => c.caseId));
    const all = [...stored, ...bundled.filter((c) => !seen.has(c.caseId))];
    return all
      .map((c) => {
        try {
          return { ...c, verdict: verdictFor(c, o.b.facts, settingsFor(o), o.now) };
        } catch {
          return c;
        }
      })
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.caseId < b.caseId ? -1 : 1));
  }

  /** Stored notes plus, on the sample, its bundled developer notes. */
  async function notesOf(o: Open, areaId: string): Promise<DebtNote[]> {
    const stored = await deps.listNotes(o.b.dataset, areaId);
    const bundled = o.b.dataset === 'sample' ? loadSampleDebtNotes(anchorOf(o.now)).filter((n) => n.areaId === areaId) : [];
    return [...stored, ...bundled].sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.noteId < b.noteId ? -1 : 1));
  }

  /** Why a case stopped: the build error of the case consumer, else the page error. */
  const failureOf = (c: ReworkCase): string | undefined => (c as ReworkCase & { buildError?: string }).buildError ?? c.pageError;

  const verdictWord =(v: Verdict): string =>
    ({
      waiting: 'waiting for the rework to be done',
      measuring: `measuring, week ${v.weeksAfter} of ${v.windowWeeks}`,
      paid_off: 'paid off, likely',
      not_clear: 'not clear yet',
      no_improvement: 'no improvement',
    })[v.state];

  const cap = (list: readonly Receipt[], n = RECEIPT_CAP): Receipt[] => list.slice(0, n);
  const capMeasure = <M extends { receipts: Receipt[] }>(m: M): M => ({ ...m, receipts: cap(m.receipts) });

  // ---------- reads ----------

  const get_area_cost: Handlers['get_area_cost'] = async (payload) => {
    const opened = await open(payload, false);
    if (!opened.ok) return opened.result;
    const { o } = opened;
    const pk = periodOf(o, payload.period);
    if (!pk.ok) return pk.result;
    const map = mapOf(o, pk.key);
    const found = areaOf(o, map, payload.area);
    if (!found.ok) return found.result;
    const ar = found.ar;
    const name = ar.area.name;
    const { rank, of } = rankOf(map, ar.area.id);
    const lead = datasetLead(o.b);
    const when = periodPhrase(map.period);

    let sentence: string;
    if (ar.leak.hours <= 0) {
      sentence = `${lead}, ${name} lost no hours to bugs, incidents, reopened work or slower features in ${when}${ar.allHours > 0 ? ` (${fmtHours(ar.allHours)} worked there)` : ' (no hours were recorded there)'}.`;
    } else {
      sentence = `${lead}, ${name} lost ${fmtHours(ar.leak.hours)} in ${when} (${measureBasis(ar.leak)}): ${partsOf(ar)}.`;
      sentence += ` That is ${fmtPct(ar.leakShare)} of the ${fmtHours(ar.allHours)} worked there${rank ? `, and ranks ${rank} of ${of} areas` : ''}.`;
    }
    const prevKey = input.previousPeriod(map.period.key, o.now);
    if (prevKey && ar.leak.hours > 0) {
      const prev = mapOf(o, prevKey).areas.find((a) => a.area.id === ar.area.id);
      if (prev && prev.allHours > 0) {
        const d = round1(ar.leak.hours - prev.leak.hours);
        sentence += d === 0 ? ` That is the same as in ${input.previousPhrase(map.period.key)} (${fmtHours(prev.leak.hours)}).` : ` That is ${fmtHours(Math.abs(d))} ${d > 0 ? 'more' : 'less'} than in ${input.previousPhrase(map.period.key)} (${fmtHours(prev.leak.hours)}).`;
      }
    }
    const top = heaviest(ar.leak.receipts);
    if (top) sentence += ` ${top}`;
    sentence += ` ${featureSentence(name, ar.featureTax, 'long')}`;
    const rate = o.b.settings.hourlyRate;
    if (rate && rate > 0 && ar.leak.hours > 0) sentence += ` At ${rate} ${o.b.settings.currency ?? 'USD'} per hour that is ${moneyPhrase(ar.leak.hours, rate, o.b.settings.currency ?? 'USD')}.`;
    sentence += syncNote(o.b) + sampleNote(o.b);

    return {
      ok: true,
      dataset: o.b.dataset,
      period: map.period,
      hoursSource: ar.leak.hoursSource,
      summary: sentence,
      openInUndertow: link(o, ar.area.id, map.period.key),
      data: {
        area: { id: ar.area.id, name },
        leak: capMeasure(ar.leak),
        unplanned: { bugs: capMeasure(ar.unplanned.bugs), incidents: capMeasure(ar.unplanned.incidents), reopened: capMeasure(ar.unplanned.reopened), total: capMeasure(ar.unplanned.total) },
        featureTax: { ...ar.featureTax, excess: capMeasure(ar.featureTax.excess) },
        allHours: ar.allHours,
        leakShare: ar.leakShare,
        rank,
        topIssues: cap(ar.leak.receipts, 5),
      },
    };
  };

  const list_hot_spots: Handlers['list_hot_spots'] = async (payload) => {
    const opened = await open(payload, false);
    if (!opened.ok) return opened.result;
    const { o } = opened;
    const pk = periodOf(o, payload.period);
    if (!pk.ok) return pk.result;
    let limit: number = ACTION_LIMITS.hotSpotsDefault;
    let clamped = false;
    if (payload.limit !== undefined && payload.limit !== null) {
      const n = input.num(payload.limit, 'The limit', false);
      if (!n.ok || n.value === undefined || n.value < 1) return failure(o, 'INVALID_INPUT', `The limit must be a whole number from 1 to ${ACTION_LIMITS.hotSpotsMax}.`, { periodKey: pk.key });
      limit = Math.floor(n.value);
      if (limit > ACTION_LIMITS.hotSpotsMax) {
        limit = ACTION_LIMITS.hotSpotsMax;
        clamped = true;
      }
    }
    const map = mapOf(o, pk.key);
    const ranked = realAreas(map).filter((a) => a.leak.hours > 0);
    const shown = ranked.slice(0, limit);
    const when = periodPhrase(map.period);
    const lead = datasetLead(o.b);
    const leakHours = ranked.reduce((t, a) => t + a.leak.hours, 0);
    const logged = leakHours > 0 ? ranked.reduce((t, a) => t + a.leak.hours * a.leak.loggedShare, 0) / leakHours : 1;
    const source = map.totals.hoursSource;

    let sentence: string;
    if (!shown.length) {
      sentence = `${lead}, no area lost hours to bugs, incidents, reopened work or slower features in ${when}.`;
    } else {
      const parts = shown.map((a) => `${a.area.name} ${fmtHours(a.leak.hours)}${a.featureTax.status === 'clear' && a.featureTax.multiplier !== undefined ? ` (features ${a.featureTax.multiplier.toFixed(1)}× as long)` : ''}`);
      sentence = `${lead}, the areas that lost the most hours in ${when} are ${joinList(parts)}`;
      sentence += `${ranked.length > shown.length ? `, the top ${shown.length} of ${ranked.length} areas that lost hours` : ''}. `;
      sentence += `Together the product lost ${fmtHours(map.totals.leak)} of ${fmtHours(map.totals.allHours)} worked (${basis(source, logged)}).`;
      if (clamped) sentence += ` The most I list is ${ACTION_LIMITS.hotSpotsMax} areas.`;
      const noArea = map.areas.find((a) => a.area.id === NO_AREA.id);
      if (noArea && noArea.leak.hours > 0) sentence += ` ${fmtHours(noArea.leak.hours)} more sits in issues that belong to no area.`;
    }
    sentence += syncNote(o.b) + sampleNote(o.b);

    return {
      ok: true,
      dataset: o.b.dataset,
      period: map.period,
      hoursSource: source,
      summary: sentence,
      openInUndertow: link(o, undefined, map.period.key),
      data: {
        areas: shown.map((a) => ({
          area: { id: a.area.id, name: a.area.name },
          leak: a.leak.hours,
          ...(a.featureTax.status === 'clear' && a.featureTax.multiplier !== undefined ? { multiplier: a.featureTax.multiplier } : {}),
          hoursSource: a.leak.hoursSource,
        })),
      },
    };
  };

  const explain_area: Handlers['explain_area'] = async (payload) => {
    const opened = await open(payload, false);
    if (!opened.ok) return opened.result;
    const { o } = opened;
    const pk = periodOf(o, payload.period);
    if (!pk.ok) return pk.result;
    const map = mapOf(o, pk.key);
    const found = areaOf(o, map, payload.area);
    if (!found.ok) return found.result;
    const ar = found.ar;
    const name = ar.area.name;
    const resolved = resolveAreas(o.b.facts, settingsFor(o));
    const stories = ar.area.id === NO_AREA.id ? [] : clusterStories(ar, map, resolved.byKey, resolved.choice.source, settingsFor(o));
    const clusters = stories.map((s) => ({ title: s.title, key: s.clusterKey, hours: round1(s.receipts.reduce((t, r) => t + r.contribution, 0)), issues: cap(s.receipts) }));
    const cases = (await casesOf(o)).filter((c) => c.areaId === ar.area.id);
    const notes = await notesOf(o, ar.area.id);
    const lead = datasetLead(o.b);
    const when = periodPhrase(map.period);

    let sentence: string;
    if (ar.leak.hours <= 0) {
      sentence = `${lead}, ${name} lost no hours to bugs, incidents, reopened work or slower features in ${when}.`;
    } else {
      sentence = `${lead}, ${name} lost ${fmtHours(ar.leak.hours)} in ${when} (${measureBasis(ar.leak)}): ${partsOf(ar)}.`;
      const top = clusters.slice(0, 3);
      if (top.length) sentence += ` The hours gather around ${joinList(top.map((c) => `"${shortSummary(c.title, 70)}" (${fmtHours(c.hours)}, ${c.issues.length} ${c.issues.length === 1 ? 'issue' : 'issues'})`))}.`;
      const complete = ar.weekly.filter((w) => toMs(w.weekStart) + 7 * 86_400_000 <= toMs(o.now));
      if (complete.length >= 4) {
        const half = Math.floor(complete.length / 2);
        const a = mean(complete.slice(0, half).map((w) => w.leak));
        const z = mean(complete.slice(complete.length - half).map((w) => w.leak));
        if (a > 0) {
          const ch = (z - a) / a;
          sentence += ` The leak per week averaged ${fmtHours(a)} in the first half of the period and ${fmtHours(z)} in the second${Math.abs(ch) >= 0.1 ? `, ${ch < 0 ? 'a fall' : 'a rise'} of ${fmtPct(Math.abs(ch))}` : ', about level'}.`;
        }
      }
    }
    sentence += ` ${featureSentence(name, ar.featureTax, 'long')}`;
    if (ar.invested.hours > 0) sentence += ` The team also put ${fmtHours(ar.invested.hours)} into work labelled as debt, which is not counted as a leak.`;
    if (cases.length) {
      sentence += ` Past rework in this area: ${joinList(cases.slice(0, 2).map((c) => `${c.epicKey ?? c.caseId} (${verdictWord(c.verdict)})`))}.`;
    }
    if (notes.length) {
      sentence += ` Developers wrote ${notes.length} ${notes.length === 1 ? 'note' : 'notes'} on this area totalling ${fmtHours(notes.reduce((t, n) => t + n.hours, 0))}; they are self-reported and not part of the figures above.`;
    }
    sentence += ' These hours correlate with the issues in the area; they do not show the reason behind them.';
    sentence += syncNote(o.b) + sampleNote(o.b);

    return {
      ok: true,
      dataset: o.b.dataset,
      period: map.period,
      hoursSource: ar.leak.hoursSource,
      summary: sentence,
      openInUndertow: link(o, ar.area.id, map.period.key),
      data: {
        area: { id: ar.area.id, name },
        breakdown: {
          bugs: capMeasure(ar.unplanned.bugs),
          incidents: capMeasure(ar.unplanned.incidents),
          reopened: capMeasure(ar.unplanned.reopened),
          total: capMeasure(ar.unplanned.total),
          featureExcess: ar.featureTax.excess.hours,
          invested: ar.invested.hours,
        },
        featureTax: { ...ar.featureTax, excess: capMeasure(ar.featureTax.excess) },
        weeklyTrend: ar.weekly,
        clusters: clusters.map(({ key, hours, issues }) => ({ key, hours, issues })),
        linkedCases: cases.map((c) => ({ caseId: c.caseId, state: c.state, verdict: c.verdict, ...(c.epicKey ? { epicKey: c.epicKey } : {}), ...(c.pageUrl ? { pageUrl: c.pageUrl } : {}) })),
        debtNotes: notes.slice(0, 10),
      },
    };
  };

  const find_similar_bugs: Handlers['find_similar_bugs'] = async (payload) => {
    const opened = await open(payload, false);
    if (!opened.ok) return opened.result;
    const { o } = opened;
    const key = input.issueKey(payload.issueKey);
    if (!key.ok) return failure(o, 'INVALID_INPUT', key.message);
    const t = input.text(payload.text, 'The text', 500, false);
    if (!t.ok) return failure(o, 'INVALID_INPUT', t.message);
    const issueKey = key.value;
    if (!issueKey && !t.value) return failure(o, 'INVALID_INPUT', 'Give a Jira issue key such as PAY-412, or a few words about the change or the bug.');

    const resolved = resolveAreas(o.b.facts, settingsFor(o));
    let query = t.value ?? '';
    let areaId = '*';
    let area: { id: string; name: string } | undefined;
    if (issueKey) {
      const item = resolved.byKey.get(issueKey);
      if (!item) {
        return failure(o, 'INVALID_INPUT', `${issueKey} is not among the issues Undertow analysed in ${o.b.dataset === 'sample' ? 'the sample product' : 'your Jira'}.${o.b.dataset === 'sample' ? ' The sample uses its own issue keys.' : ' It may be newer than the last sync, or outside the chosen projects.'}`);
      }
      if (!query) query = item.summary;
      const atts = resolved.byItem.get(item)?.areas ?? [];
      const best = [...atts].sort((x, y) => y.weight - x.weight || (x.areaId < y.areaId ? -1 : 1))[0];
      if (best && best.areaId !== NO_AREA.id) {
        const a = resolved.areas.get(best.areaId);
        if (a) {
          areaId = a.id;
          area = { id: a.id, name: a.name };
        }
      }
    }
    const similar = similarIssues(query, o.b.facts, areaId, 3, { settings: settingsFor(o), ...(issueKey ? { excludeKey: issueKey } : {}) });
    const lead = datasetLead(o.b);
    const where = area ? ` in ${area.name}` : ' across all areas';
    const what = issueKey ? issueKey : 'this description';
    let sentence: string;
    if (!similar.length) {
      sentence = `${lead}, no past bug or incident${where} is worded closely enough to ${what} to count as similar (at least 20% shared words are needed).`;
    } else {
      const total = similar.reduce((s, r) => s + r.hours, 0);
      sentence = `${lead}, ${similar.length} past ${similar.length === 1 ? 'bug or incident' : 'bugs and incidents'}${where} ${similar.length === 1 ? 'is' : 'are'} worded like ${what}: ${joinList(similar.map((r) => `${r.issueKey} "${shortSummary(r.summary)}" (${fmtHours(r.hours)})`))}. Together they took ${fmtHours(total)}.`;
      sentence += ' They match by wording only, so they may not share a cause.';
    }
    sentence += syncNote(o.b) + sampleNote(o.b);
    return {
      ok: true,
      dataset: o.b.dataset,
      summary: sentence,
      openInUndertow: link(o, area?.id),
      data: { ...(area ? { area } : {}), similar },
    };
  };

  const check_payoff: Handlers['check_payoff'] = async (payload) => {
    const opened = await open(payload, false);
    if (!opened.ok) return opened.result;
    const { o } = opened;
    const id = input.caseId(payload.caseId);
    if (!id.ok) return failure(o, 'INVALID_INPUT', id.message);
    let cases = await casesOf(o);
    let areaFilter: { id: string; name: string } | undefined;
    if (id.value) {
      cases = cases.filter((c) => c.caseId === id.value);
      if (!cases.length) return failure(o, 'INVALID_INPUT', `There is no case "${input.echo(id.value)}" in ${o.b.dataset === 'sample' ? 'the sample product' : 'your Jira'}.`);
    } else if (payload.area !== undefined && payload.area !== null && payload.area !== '') {
      const map = mapOf(o, o.b.settings.defaultPeriod);
      const found = areaOf(o, map, payload.area);
      if (!found.ok) return found.result;
      areaFilter = { id: found.ar.area.id, name: found.ar.area.name };
      cases = cases.filter((c) => c.areaId === areaFilter?.id);
    }
    const lead = datasetLead(o.b);
    const shown = cases.slice(0, 5);
    let sentence: string;
    if (!shown.length) {
      sentence = `${lead}, ${areaFilter ? `no rework case has been built for ${areaFilter.name} yet` : 'no rework case has been built yet'}. Undertow can build one for an area that leaks more than a typical area.`;
    } else {
      const head = shown.length === 1 ? '' : `${lead}, ${cases.length} rework ${cases.length === 1 ? 'case' : 'cases'}${cases.length > shown.length ? `, the newest ${shown.length} shown` : ''}. `;
      const each = shown
        .map((c) => `${c.epicKey ? `${c.epicKey}: ` : ''}${c.state === 'failed' ? `Building this case stopped: ${failureOf(c) ?? 'no reason was recorded'}. ` : ''}${c.verdict.sentence}`)
        .join(' ');
      sentence = shown.length === 1 ? `${lead}, ${each}` : `${head}${each}`;
      sentence += ' The comparison correlates with the rework; Undertow cannot show the rework was the cause.';
    }
    sentence += syncNote(o.b) + sampleNote(o.b);
    const first = shown[0];
    return {
      ok: true,
      dataset: o.b.dataset,
      summary: sentence,
      openInUndertow: link(o, first && shown.length === 1 ? first.areaId : areaFilter?.id),
      data: {
        cases: shown.map((c) => ({ caseId: c.caseId, area: { id: c.areaId, name: c.areaName }, verdict: c.verdict, ...(c.epicKey ? { epicKey: c.epicKey } : {}), ...(c.pageUrl ? { pageUrl: c.pageUrl } : {}) })),
      },
    };
  };

  // ---------- writes ----------

  const log_debt_note: Handlers['log_debt_note'] = async (payload) => {
    const opened = await open(payload, true);
    if (!opened.ok) return opened.result;
    const { o } = opened;
    const accountId = o.accountId as string;
    const hrs = input.num(payload.hours, 'The hours', true);
    if (!hrs.ok || hrs.value === undefined) return failure(o, 'INVALID_INPUT', hrs.ok ? 'The hours are required.' : hrs.message);
    if (hrs.value < ACTION_LIMITS.debtHoursMin || hrs.value > ACTION_LIMITS.debtHoursMax) {
      return failure(o, 'INVALID_INPUT', `The hours must be between ${ACTION_LIMITS.debtHoursMin} and ${ACTION_LIMITS.debtHoursMax}. A note records one stretch of lost time, not a whole sprint.`);
    }
    const note = input.text(payload.note, 'The note', ACTION_LIMITS.debtNoteMaxChars, true);
    if (!note.ok || note.value === undefined) return failure(o, 'INVALID_INPUT', note.ok ? 'The note is required.' : note.message);
    const key = input.issueKey(payload.issueKey);
    if (!key.ok) return failure(o, 'INVALID_INPUT', key.message);

    let area: Area | undefined;
    if (payload.area !== undefined && payload.area !== null && payload.area !== '') {
      const map = mapOf(o, o.b.settings.defaultPeriod);
      const found = areaOf(o, map, payload.area);
      if (!found.ok) return found.result;
      area = found.ar.area;
    }
    let issueKnown = false;
    if (key.value) {
      const resolved = resolveAreas(o.b.facts, settingsFor(o));
      const item = resolved.byKey.get(key.value);
      issueKnown = item !== undefined;
      if (item && !area) {
        const best = [...(resolved.byItem.get(item)?.areas ?? [])].sort((x, y) => y.weight - x.weight || (x.areaId < y.areaId ? -1 : 1))[0];
        const a = best && best.areaId !== NO_AREA.id ? resolved.areas.get(best.areaId) : undefined;
        if (a) area = a;
      }
    }
    if (area && area.id === NO_AREA.id) area = undefined;

    const since = new Date(toMs(o.now) - 3_600_000).toISOString();
    const recent = (await deps.listNotes(o.b.dataset)).filter((n) => n.authorId === accountId && n.createdAt > since).length;
    if (recent >= NOTE_RATE_PER_HOUR) return failure(o, 'RATE_LIMITED', `You have logged ${recent} notes in the last hour. Wait a little before adding more.`);

    const hours = Math.round(hrs.value * 100) / 100;
    const moduleKey = String(payload.context?.moduleKey ?? '');
    const bucket = Math.floor(toMs(o.now) / 600_000);
    const noteId = `n-${hashHex(`${accountId}|${o.b.dataset}|${area?.id ?? ''}|${key.value ?? ''}|${hours}|${note.value}|${bucket}`)}`;
    const row: DebtNote = {
      noteId,
      dataset: o.b.dataset,
      ...(area ? { areaId: area.id } : {}),
      ...(key.value ? { issueKey: key.value } : {}),
      hours,
      note: note.value,
      authorId: accountId,
      createdAt: o.now,
      source: /mcp/i.test(moduleKey) ? 'mcp' : 'rovo',
    };
    const existing = (await deps.listNotes(o.b.dataset)).find((n) => n.noteId === noteId);
    if (!existing) await deps.addNote(row);

    const target = [area ? area.name : undefined, key.value].filter(Boolean);
    let sentence = `${existing ? 'This note was already logged a moment ago' : 'Logged'} ${fmtHours(hours)} of lost time${target.length ? ` against ${joinList(target as string[])}` : ''}.`;
    sentence += ' It is kept as a developer note, apart from the hours measured from Jira, and shows in Undertow' + (area ? ` under ${area.name}` : '') + '.';
    if (key.value && !issueKnown) sentence += ` ${key.value} is not among the analysed issues, so it is saved as given.`;
    if (!area) sentence += ' No area was given or found, so it is not attached to an area.';
    sentence += o.b.dataset === 'sample' ? ' It was saved in the sample product, not in your Jira data.' : '';
    return {
      ok: true,
      dataset: o.b.dataset,
      summary: sentence,
      openInUndertow: link(o, area?.id),
      data: existing ?? row,
    };
  };

  async function startCaseFor(payload: ActionPayload<'build_case' | 'create_rework_epic'>, withPage: boolean): Promise<ActionResult<ActionData<'build_case'>>> {
    const opened = await open(payload, true);
    if (!opened.ok) return opened.result;
    const { o } = opened;
    const accountId = o.accountId as string;
    const pk = periodOf(o, payload.period);
    if (!pk.ok) return pk.result;
    const rate = withPage ? input.num((payload as ActionPayload<'build_case'>).hourlyRate, 'The hourly rate', false) : ({ ok: true, value: undefined } as const);
    if (!rate.ok) return failure(o, 'INVALID_INPUT', rate.message, { periodKey: pk.key });
    if (rate.value !== undefined && (rate.value <= 0 || rate.value > 100_000)) return failure(o, 'INVALID_INPUT', 'The hourly rate must be more than 0 and at most 100000.', { periodKey: pk.key });
    const map = mapOf(o, pk.key);
    const found = areaOf(o, map, payload.area);
    if (!found.ok) return found.result;
    const ar = found.ar;
    const name = ar.area.name;
    if (ar.area.id === NO_AREA.id) return failure(o, 'INVALID_INPUT', 'Issues without an area cannot get a rework case. Give them an area first, then ask again.', { periodKey: pk.key });

    const s = o.b.settings;
    const epicProjectKey = o.b.dataset === 'sample' ? s.sampleProjectKey : s.epicProjectKey;
    if (!epicProjectKey) {
      return failure(
        o,
        'NOT_CONFIGURED',
        o.b.dataset === 'sample'
          ? 'The sample product is not in your Jira yet, so there is nowhere to create its epic. Put the sample into Jira from Undertow first (it takes a few minutes), or ask for a case on your own data.'
          : 'No Jira project is chosen for rework epics. Choose one in Undertow settings, then ask again.',
        { areaId: ar.area.id, periodKey: pk.key },
      );
    }
    if (withPage && !s.confluenceSpaceId) {
      return failure(o, 'NOT_CONFIGURED', 'No Confluence space is chosen for the case page. Choose one in Undertow settings, or create only the epic instead.', { areaId: ar.area.id, periodKey: pk.key });
    }

    let plan: CasePlan;
    try {
      plan = planCase(map, o.b.facts, ar.area.id, { ...s, ...(rate.value !== undefined ? { hourlyRate: rate.value } : {}) });
    } catch (e) {
      if (e instanceof EngineError) return failure(o, e.code === 'AREA_NOT_FOUND' ? 'AREA_NOT_FOUND' : e.code === 'NO_CASE_POSSIBLE' ? 'NO_CASE_POSSIBLE' : 'INVALID_INPUT', e.message, { areaId: ar.area.id, periodKey: pk.key });
      throw e;
    }
    if (!plan.paybackWeeks) {
      return failure(o, 'NO_CASE_POSSIBLE', `${NO_CASE_SENTENCE}: ${name} lost ${fmtPct(plan.currentShare)} of its hours, the median of the other areas is ${fmtPct(plan.targetShare)}, so a rework would not pay back.`, { areaId: ar.area.id, periodKey: pk.key });
    }

    const existing = (await deps.listCases(o.b.dataset)).find((c) => c.areaId === ar.area.id && (c.state !== 'done' || toMs(o.now) - toMs(c.createdAt) < 600_000));
    if (existing) {
      const link2 = existing.epicKey ? ` (epic ${existing.epicKey})` : '';
      return failure(
        o,
        existing.state === 'failed' ? 'INTERNAL' : 'JOB_RUNNING',
        existing.state === 'failed'
          ? `The last case for ${name}${link2} stopped before it was finished. Open it in Undertow to retry the step that failed.`
          : `A case for ${name}${link2} is already ${existing.state === 'done' ? 'built a moment ago' : 'being built'}. Open it in Undertow instead of making a second one.`,
        { areaId: ar.area.id, periodKey: pk.key },
      );
    }

    const caseId = `case-${deps.newId()}`;
    const keep = ar.weekly.filter((w) => toMs(w.weekStart) + 7 * 86_400_000 <= toMs(o.now));
    const weeksKept = keep.length >= 8 ? keep : ar.weekly;
    const row: ReworkCase = {
      caseId,
      dataset: o.b.dataset,
      areaId: ar.area.id,
      areaName: name,
      createdAt: o.now,
      createdBy: accountId,
      state: 'draft',
      plan,
      baseline: { weeks: weeksKept.map((w) => ({ weekStart: w.weekStart, leak: w.leak, all: w.all })) },
      storyKeys: [],
      verdict: { state: 'waiting', weeksAfter: 0, windowWeeks: plan.afterWindowWeeks, beforeShare: plan.currentShare, activityChanged: false, sentence: '' },
      version: 1,
    };
    row.verdict = verdict(row, [], o.now);
    const started = await deps.startCase(row, {
      caseId,
      dataset: o.b.dataset,
      accountId,
      epicProjectKey,
      ...(withPage && s.confluenceSpaceId ? { spaceId: s.confluenceSpaceId } : {}),
      ...(withPage ? {} : { epicOnly: true }),
    });
    const got = await deps.waitForCase(caseId, started.jobId, ACTION_LIMITS.buildCaseWaitSeconds * 1000);
    const c = got.case ?? row;

    const lead = datasetLead(o.b);
    const storyTitles = plan.stories.map((x) => x.title);
    const savings = plan.savingsPerWeek;
    let plain = `${plan.stories.length} ${plan.stories.length === 1 ? 'story' : 'stories'}, planned at ${fmtHours(plan.costHours)}. If the leak in ${name} falls from ${fmtPct(plan.currentShare)} to ${fmtPct(plan.targetShare)} of its hours, it saves about ${fmtHours(savings.mid)} a week (likely ${fmtHours(savings.low)} to ${fmtHours(savings.high)}) and pays back in ${weeksRange(plan.paybackWeeks)}.`;
    if (plan.money) plain += ` At ${plan.money.rate} ${plan.money.currency} per hour the rework costs ${moneyPhrase(plan.costHours, plan.money.rate, plan.money.currency)}.`;
    plain += ` Undertow will check ${plan.afterWindowWeeks} weeks after the rework whether the leak fell.`;

    let sentence: string;
    let ok = true;
    let errorOut: ActionResult<never>['error'];
    if (c.state === 'failed') {
      ok = false;
      errorOut = { code: 'INTERNAL', message: failureOf(c) ?? 'The case could not be built. Open it in Undertow to retry.' };
      sentence = `Building the case for ${name} stopped: ${errorOut.message}${c.epicKey ? ` The epic ${c.epicKey} exists.` : ''}`;
    } else if (c.state === 'done' || c.state === 'epic_updated' || (!withPage && c.state === 'stories_created')) {
      const made = [c.epicKey ? `epic ${c.epicKey}` : 'the epic', ...(withPage ? [c.pageUrl ? 'a Confluence page' : ''] : [])].filter(Boolean);
      sentence = `${lead}, the rework case for ${name} is built: ${joinList(made)} with ${plain}`;
      if (withPage && !c.pageUrl) sentence += ` The Confluence page was not created${c.pageError ? `: ${c.pageError}` : ''}. The epic is there; Undertow can retry the page.`;
    } else {
      sentence = `${lead}, the rework case for ${name} is being built (step: ${stepWord(c.state)}). It carries ${plain} The epic${withPage ? ' and page' : ''} appear in Jira${withPage ? ' and Confluence' : ''} as the steps finish; Undertow shows the progress.`;
    }
    sentence += syncNote(o.b) + sampleNote(o.b);

    const data = {
      caseId,
      state: c.state,
      ...(c.epicKey ? { epicKey: c.epicKey } : {}),
      ...(withPage && c.pageUrl ? { pageUrl: c.pageUrl } : {}),
      plan: { costHours: plan.costHours, savingsPerWeek: plan.savingsPerWeek, paybackWeeks: plan.paybackWeeks, stories: storyTitles },
    };
    return {
      ok,
      dataset: o.b.dataset,
      period: map.period,
      hoursSource: ar.leak.hoursSource,
      summary: sentence,
      openInUndertow: link(o, ar.area.id, map.period.key),
      data,
      ...(errorOut ? { error: errorOut } : {}),
    };
  }

  const stepWord = (s: ReworkCase['state']): string =>
    ({ draft: 'queued', epic_created: 'epic created', stories_created: 'stories created', links_created: 'issues linked', page_created: 'page created', epic_updated: 'finishing', done: 'done', failed: 'failed' })[s];

  return {
    get_area_cost,
    list_hot_spots,
    explain_area,
    find_similar_bugs,
    log_debt_note,
    build_case: (payload) => startCaseFor(payload, true),
    create_rework_epic: (payload) => startCaseFor(payload, false) as Promise<ActionResult<ActionData<'create_rework_epic'>>>,
    check_payoff,
  };
}

