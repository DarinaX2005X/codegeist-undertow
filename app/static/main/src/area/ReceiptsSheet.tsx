// Receipts: the issues one number is counted from, on a sheet slid over the chart. Opened by every number on the map
// and the area. The sum of the rows is shown at the foot and is the number that was opened.
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Button, IconClose, IconInfo, IssueKey, Receipts } from '@kit';
import type { Area, IssueKeyLink, LossKind } from '@kit';
import type { Receipt } from '@engine-types';
import { fmtH, r1 } from '../api/adapter';
import { PATHS, useShell } from '../shell/context';

export interface ReceiptsRequest {
  /** what the number measures, e.g. "Lost in Payments in the last 90 days" */
  title: string;
  key?: string;
  /** the number itself, as shown where it was opened */
  hours: number;
  area: Area;
  kinds: LossKind[];
  /** one line under the title: basis or the rule the number follows */
  note?: ReactNode;
  /** rows that are not a kind of loss (work already invested in debt): listed as they are, no kind bands */
  plain?: Receipt[];
}

function PlainRows({ rows, keyLink }: { rows: Receipt[]; keyLink: (k: string) => IssueKeyLink }) {
  const max = Math.max(...rows.map((r) => r.contribution), 0.1);
  return (
    <ol className="ut-receipts__rows ut-receipts">
      {rows.map((r) => (
        <li key={r.issueKey} className="ut-receipt">
          <IssueKey k={r.issueKey} {...keyLink(r.issueKey)} />
          <span className="ut-receipt__summary">
            <span className="ut-receipt__title">{r.summary}</span>
            <span className="ut-receipt__meta">{r.reason}</span>
          </span>
          <span className="ut-receipt__line">
            <span style={{ width: `${(r.contribution / max) * 100}%` }} data-basis={r.hoursSource === 'logged' ? 'logged' : 'estimated'} />
          </span>
          <span className="ut-fig-m ut-receipt__hours">
            {fmtH(r.contribution)}
            <span className="ut-figure__unit"> h</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

export function ReceiptsSheet({ req, onClose }: { req: ReceiptsRequest; onClose: () => void }) {
  const s = useShell();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = oldOverflow;
      prev?.focus?.({preventScroll: true});
    };
  }, []);

  const [query, setQuery] = useState(req.key??'');
  const search=useRef<HTMLInputElement>(null);
  const needle=query.trim().toLocaleLowerCase();
  const matches=(...text:string[])=>!needle||(query===req.key ? text[0]===req.key : text.join(' ').toLocaleLowerCase().includes(needle));
  const plain=req.plain?.filter(r=>matches(r.issueKey,r.summary,r.reason));
  const issues=req.area.issues.filter(i=>req.kinds.includes(i.kind)&&matches(i.key,i.summary,i.status,i.basis));
  const byKind={bug:0,incident:0,reopened:0,feature:0};
  for(const issue of issues) byKind[issue.kind]=r1(byKind[issue.kind]+issue.hours);
  const rows = plain ? plain.map(r=>({key:r.issueKey,hours:r.contribution})) : issues;
  const sum = r1(rows.reduce((t, i) => t + i.hours, 0));
  const view: Area = { ...req.area, issues, byKind:needle?byKind:req.area.byKind };
  const bundled = s.dataset === 'sample' && s.overview.datasets.sample.source === 'bundled';

  return (
    <div className="ut-rs-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="ut-rs ut-sheet" role="dialog" aria-modal aria-labelledby="ut-rs-title" tabIndex={-1} ref={ref}
        onKeyDown={e => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onClose();
          } else if (e.key === 'Tab') {
            const targets = e.currentTarget.querySelectorAll<HTMLElement>('button:enabled, input:enabled, a[href], [tabindex="0"]');
            const first = targets[0];
            const last = targets[targets.length - 1];
            if (e.shiftKey && (document.activeElement === first || document.activeElement === e.currentTarget)) {
              e.preventDefault();
              last?.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
              e.preventDefault();
              first?.focus();
            }
          }
        }}>
        <header className="ut-rs__head">
          <div className="ut-rs__what">
            <p className="ut-fig-l ut-rs__num">
              {fmtH(req.hours)}
              <span className="ut-figure__unit">h</span>
            </p>
            <h2 className="ut-heading" id="ut-rs-title">{req.title}</h2>
            {req.note && <p className="ut-small">{req.note}</p>}
          </div>
          <button className="ut-iconbtn" aria-label="Close" onClick={onClose}>
            <IconClose size={18} />
          </button>
        </header>
        <div className="ut-find">
          <input ref={search} type="text" aria-label="Find an issue" placeholder="Find a key or summary" value={query} onChange={e=>setQuery(e.target.value)}/>
          {query && <button aria-label="Clear search" className="ut-iconbtn" onClick={()=>{setQuery('');search.current?.focus();}}><IconClose size={16}/></button>}
        </div>
        <div className="ut-rs__body" tabIndex={0} role="region" aria-label="Issues">
          {plain && rows.length ? (
            <PlainRows rows={plain} keyLink={s.issueLink} />
          ) : rows.length ? (
            <Receipts area={view} kinds={req.kinds} keyLink={s.issueLink} />
          ) : (
            <p className="ut-body ut-quiet">{needle?'No matching issues. Try another key or word.':'No issues added hours in this period.'}</p>
          )}
        </div>
        <footer className="ut-rs__foot">
          <p className="ut-label" aria-live="polite">
            {rows.length} {rows.length === 1 ? 'issue adds' : 'issues add'} up to{' '}
            <span className="ut-fig-m">
              {fmtH(sum)}
              <span className="ut-figure__unit"> h</span>
            </span>
          </p>
          {bundled && (
            <div className="ut-rs__sample">
              <IconInfo size={18} />
              <p className="ut-small">
                Sample keys open in Jira after import.
              </p>
              {s.has(PATHS.start) && (
                <Button variant="quiet" onClick={() => s.navigate(PATHS.start)}>
                  Review import options
                </Button>
              )}
            </div>
          )}
        </footer>
      </div>
    </div>
  );
}
