import { useState } from 'react';
import type { Area } from '../data/derive';
import { KIND_LABEL, fmtHours } from '../data/derive';
import type { LossKind } from '../data/sample';
import { IssueKey } from './Controls';
import type { IssueKeyLink } from './Controls';
import { KIND_ICON } from './Icons';

/*
  Receipts: the issues a number is counted from. Grouped by kind; each group
  opens with a band carrying its sign, its word and its subtotal, so the
  heaviest group is found before any row is read. Each row: the key (opens the
  issue in Jira), the summary, its share of the area as a sounding line, the
  basis mark and the hours. No rule under every row; rows are told apart by air
  and by the hover plate.
*/

function BasisMark({ basis }: { basis: 'logged' | 'estimated' }) {
  return (
    <span className="ut-basis" title={basis === 'logged' ? 'Hours from worklogs' : 'Estimated from time in status'}>
      <svg width="18" height="8" aria-hidden>
        <path d="M1 4H17" className={basis === 'logged' ? 'ut-legend__solid' : 'ut-legend__dashed'} />
      </svg>
      <span className="ut-visually-hidden">{basis === 'logged' ? 'from worklogs' : 'estimated'}</span>
    </span>
  );
}

export function Receipts({
  area, kinds = ['bug', 'incident', 'reopened'], limit, highlight, keyLink,
}: { area: Area; kinds?: LossKind[]; limit?: number; highlight?: string[]; keyLink?: (key: string) => IssueKeyLink }) {
  const [open, setOpen] = useState<string | null>(null);
  const groups = kinds
    .map((k) => ({ kind: k, issues: area.issues.filter((i) => i.kind === k), hours: area.byKind[k] }))
    .filter((g) => g.issues.length)
    .sort((a, b) => b.hours - a.hours);
  const max = Math.max(...area.issues.map((i) => i.hours));
  const hl = new Set(highlight || []);
  return (
    <div className="ut-receipts">
      {groups.map((g) => {
        const Icon = KIND_ICON[g.kind];
        const rows = limit && open !== g.kind ? g.issues.slice(0, limit) : g.issues;
        return (
          <section key={g.kind} className="ut-receipts__group" aria-label={KIND_LABEL[g.kind].many}>
            <header className="ut-receipts__band" data-kind={g.kind}>
              <Icon size={18} />
              <h3 className="ut-label">{KIND_LABEL[g.kind].many}</h3>
              <span className="ut-small ut-receipts__count">{g.issues.length} {g.issues.length === 1 ? 'issue' : 'issues'}</span>
              <span className="ut-fig-m ut-receipts__sub">
                {fmtHours(g.hours)}
                <span className="ut-figure__unit"> h</span>
              </span>
            </header>
            <ol className="ut-receipts__rows">
              {rows.map((iss) => (
                <li key={iss.key} className="ut-receipt" data-hl={hl.has(iss.key) || undefined}>
                  <IssueKey k={iss.key} {...keyLink?.(iss.key)} />
                  <span className="ut-receipt__summary">
                    <span className="ut-receipt__title">{iss.summary}</span>
                    <span className="ut-receipt__meta">
                      {iss.status}
                      {iss.reopenedTimes ? `, reopened ${iss.reopenedTimes === 1 ? 'once' : `${iss.reopenedTimes} times`}` : ''}
                    </span>
                  </span>
                  <span className="ut-receipt__line" title={iss.basis === 'logged' ? 'Hours from worklogs' : 'Estimated from time in status'}>
                    <span style={{ width: `${(iss.hours / max) * 100}%` }} data-basis={iss.basis} />
                    <span className="ut-visually-hidden">{iss.basis === 'logged' ? 'from worklogs' : 'estimated from time in status'}</span>
                  </span>
                  <span className="ut-fig-m ut-receipt__hours">
                    {fmtHours(iss.hours)}
                    <span className="ut-figure__unit"> h</span>
                  </span>
                </li>
              ))}
            </ol>
            {limit && g.issues.length > limit && (
              <button className="ut-receipts__more" aria-expanded={open === g.kind} onClick={() => setOpen((o) => (o === g.kind ? null : g.kind))}>
                {open === g.kind ? 'Show fewer' : `Show ${g.issues.length - limit} more ${KIND_LABEL[g.kind].many.toLowerCase()}`}
              </button>
            )}
          </section>
        );
      })}
    </div>
  );
}

/* Feature tax: an ordinary feature here against the product median, on one scale. */
export function FeatureTax({ area, productMedian, keyLink }: { area: Area; productMedian: number; keyLink?: (key: string) => IssueKeyLink }) {
  const max = Math.max(area.featureMedianHours, productMedian, ...area.features.map((f) => f.hours));
  const pct = (h: number) => `${(h / max) * 100}%`;
  return (
    <div className="ut-tax">
      <div className="ut-tax__head">
        <p className="ut-fig-l">
          {area.featureTax.toFixed(1)}
          <span className="ut-figure__unit">×</span>
        </p>
        <p className="ut-small">
          An ordinary feature in {area.name} takes {fmtHours(area.featureMedianHours)} hours of work; across the product the median is {fmtHours(productMedian)} hours.
        </p>
      </div>
      <div className="ut-tax__scale" role="img" aria-label={`${area.name} median ${area.featureMedianHours} hours, product median ${productMedian} hours`}>
        <div className="ut-tax__row">
          <span className="ut-small">Product median</span>
          <span className="ut-tax__track"><span className="ut-tax__bar ut-tax__bar--base" style={{ width: pct(productMedian) }} /></span>
          <span className="ut-fig-s">{fmtHours(productMedian)} h</span>
        </div>
        <div className="ut-tax__row">
          <span className="ut-small">{area.name} median</span>
          <span className="ut-tax__track"><span className="ut-tax__bar" style={{ width: pct(area.featureMedianHours) }} /></span>
          <span className="ut-fig-s">{fmtHours(area.featureMedianHours)} h</span>
        </div>
      </div>
      <ul className="ut-tax__features">
        {area.features.map((f) => (
          <li key={f.key}>
            <IssueKey k={f.key} {...keyLink?.(f.key)} />
            <span className="ut-tax__fsum">{f.summary}</span>
            <BasisMark basis={f.basis} />
            <span className="ut-fig-s">{fmtHours(f.hours)} h</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
