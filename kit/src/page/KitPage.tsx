import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { PERIODS } from '../data/sample';
import { PRODUCT_FEATURE_MEDIAN_HOURS, SAMPLE_AREAS, round1 } from '../data/derive';
import type { Area } from '../data/derive';
import { AppIcon, Logo, Mark } from '../components/Mark';
import { Button, ChoiceList, Field, IssueKey, Notice, PeriodPicker, Segmented, TextLink } from '../components/Controls';
import { Figure } from '../components/Figure';
import { Sounding, SoundingKey } from '../components/Sounding';
import { Receipts } from '../components/Receipts';
import { IconAlert, IconInfo } from '../components/Icons';
import * as Ic from '../components/Icons';
import {
  AreaScreen, CaseDialogScreen, CaseScreen, CheckScreen, IssuePanelScreen, MapEmptyScreen, MapScreen, byJourney,
} from '../screens/Screens';

function Frame({ title, note, width, children, id }: { title: string; note?: string; width?: number; children: ReactNode; id?: string }) {
  return (
    <figure className="kit-frame" id={id}>
      <figcaption className="kit-frame__cap">
        <span className="ut-label">{title}</span>
        {note && <span className="ut-small">{note}</span>}
      </figcaption>
      <div className="kit-frame__win" style={width ? { maxWidth: width } : undefined}>
        {children}
      </div>
    </figure>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="kit-section" id={id} aria-labelledby={`${id}-h`}>
      <h2 className="ut-title kit-section__h" id={`${id}-h`}>{title}</h2>
      {children}
    </section>
  );
}

const lum = (hex: string) => {
  const h = hex.trim().replace('#', '');
  const c = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a: string, b: string) => {
  const x = lum(a), y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

const ROLES: [string, string][] = [
  ['--field', 'the chart sheet, page canvas'],
  ['--sheet', 'sheets on the chart: panels, dialogs, menus'],
  ['--inset', 'grouped plates, pressed, switch track'],
  ['--rule', 'structural hairlines'],
  ['--rule-strong', 'control edges'],
  ['--text', 'primary text, the waterline, focus'],
  ['--text-2', 'secondary text'],
  ['--text-3', 'hints and quiet notes'],
  ['--sea-1', 'shallow water'],
  ['--sea-3', 'water at middle depth, issue lines'],
  ['--sea-5', 'deep water, issue keys'],
  ['--land', 'the seabed: hours not lost'],
  ['--flare', 'the one accent: the leak being acted on'],
  ['--worse', 'more hours lost, errors'],
  ['--better', 'fewer hours lost, paid off'],
];
const PAIRS: [string, string, string][] = [
  ['--text', '--field', 'body text'],
  ['--text-2', '--field', 'secondary text'],
  ['--text-3', '--field', 'hints'],
  ['--text-3', '--sheet', 'hints on a sheet'],
  ['--on-flare', '--flare', 'primary button label'],
  ['--sea-5', '--field', 'issue key'],
  ['--worse', '--field', 'comparison, worse'],
  ['--better', '--field', 'comparison, better'],
  ['--text', '--land', 'soundings on the seabed'],
];

function Tokens({ theme }: { theme: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [vals, setVals] = useState<Record<string, string>>({});
  useLayoutEffect(() => {
    const t = setTimeout(() => {
      if (!ref.current) return;
      const cs = getComputedStyle(ref.current);
      const out: Record<string, string> = {};
      [...ROLES.map((r) => r[0]), '--on-flare'].forEach((k) => (out[k] = cs.getPropertyValue(k).trim()));
      setVals(out);
    }, 380);
    return () => clearTimeout(t);
  }, [theme]);
  return (
    <div ref={ref} className="kit-tokens">
      <div className="kit-swatches">
        {ROLES.map(([k, use]) => (
          <div key={k} className="kit-swatch">
            <span className="kit-swatch__chip" style={{ background: `var(${k})` }} />
            <span className="ut-label">{k}</span>
            <span className="ut-small">{vals[k]}</span>
            <span className="ut-small">{use}</span>
          </div>
        ))}
      </div>
      <table className="kit-pairs">
        <thead>
          <tr><th>Pair, measured in this theme</th><th>Text</th><th>Ground</th><th>Ratio</th></tr>
        </thead>
        <tbody>
          {PAIRS.map(([fg, bg, use]) => {
            const r = vals[fg] && vals[bg] ? ratio(vals[fg], vals[bg]) : 0;
            return (
              <tr key={fg + bg}>
                <td>{use}</td>
                <td><span className="kit-pairs__sample" style={{ color: `var(${fg})`, background: `var(${bg})` }}>{fg}</span></td>
                <td className="ut-small">{bg}</td>
                <td className="ut-fig-s">{r ? `${r.toFixed(2)} : 1` : ''}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const TYPE: [string, string, ReactNode][] = [
  ['ut-display', 'display 44, semibold, wide 112', 'Payments lost 212 hours last quarter'],
  ['ut-title', 'title 26, semibold, wide 112', 'Where the 212 hours went'],
  ['ut-heading', 'heading 18, semibold', 'Similar past bugs'],
  ['ut-body', 'body 15, regular, 1.5', 'Every number on this page opens the Jira issues it is counted from.'],
  ['ut-label', 'label 13, semibold', 'Reopened issues'],
  ['ut-small', 'small 13, regular', '68% from worklogs, the rest estimated from time in status'],
  ['ut-fig-xl', 'figure xl 64, italic semibold', '212'],
  ['ut-fig-l', 'figure l 32, italic semibold', '2.3×'],
  ['ut-fig-m', 'figure m 18, italic semibold', '31 h'],
  ['ut-fig-s', 'figure s 13, italic medium', 'PAY-412 0123456789'],
];

export function KitPage() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);
  const [period, setPeriod] = useState('q3');
  const [src, setSrc] = useState<'sample' | 'mine'>('sample');
  const [field, setField] = useState('85');
  const [choice, setChoice] = useState<'a' | 'b'>('a');
  const pay = SAMPLE_AREAS.find((a) => a.id === 'payments')!;
  const ntf = SAMPLE_AREAS.find((a) => a.id === 'notifications')!;
  const journey = byJourney(SAMPLE_AREAS);
  const [sel, setSel] = useState('checkout');
  /* the same areas with the feature-tax part of each leak, as the engine returns them */
  const withParts: Area[] = journey.map((a) => {
    const clear = a.features.length >= 5;
    const feat = clear
      ? a.features
          .filter((f) => f.hours > PRODUCT_FEATURE_MEDIAN_HOURS)
          .map((f) => ({ key: f.key, summary: f.summary, kind: 'feature' as const, hours: round1(f.hours - PRODUCT_FEATURE_MEDIAN_HOURS), basis: f.basis, status: 'Done' }))
      : [];
    const featH = round1(feat.reduce((t, f) => t + f.hours, 0));
    return {
      ...a,
      issues: [...a.issues, ...feat],
      lostHours: round1(a.lostHours + featH),
      byKind: { ...a.byKind, feature: featH },
      featureTax: clear ? a.featureTax : NaN,
      featureTaxLabel: clear ? undefined : `${a.features.length} features, too few`,
    };
  });
  const noPrevious: Area[] = withParts.map((a) => ({ ...a, previousLostHours: null }));

  return (
    <div className="ut-root kit">
      <header className="kit-head">
        <Logo height={26} />
        <nav className="kit-nav" aria-label="Kit sections">
          {[['screens', 'Screens'], ['object', 'The Sounding'], ['controls', 'Controls'], ['figures', 'Figures and receipts'], ['brand', 'Mark and icon'], ['tokens', 'Tokens']].map(([id, t]) => (
            <a key={id} className="ut-link" href={`#${id}`}>{t}</a>
          ))}
        </nav>
        <Segmented label="Theme" value={theme} onChange={setTheme} options={[{ id: 'light', label: 'Light' }, { id: 'dark', label: 'Dark' }]} />
      </header>

      <main className="kit-main">
        <Section id="screens" title="Screens">
          <Frame title="Map, the first screen of the global page">
            <MapScreen />
          </Frame>
          <Frame title="One area and its receipts">
            <AreaScreen />
          </Frame>
          <div className="kit-row">
            <Frame title="Build the case, before anything is created">
              <CaseDialogScreen />
            </Frame>
          </div>
          <Frame title="The case while it is built">
            <CaseScreen state="building" stage={2} />
          </Frame>
          <Frame title="The case built">
            <CaseScreen state="done" />
          </Frame>
          <Frame title="The case half built: the epic failed">
            <CaseScreen state="partial" />
          </Frame>
          <Frame title="Check after the rework">
            <CheckScreen />
          </Frame>
          <div className="kit-row kit-row--panels">
            <Frame title="Issue panel, costly area" width={360}><IssuePanelScreen mode="costly" /></Frame>
            <Frame title="Issue panel, calm area" width={360}><IssuePanelScreen mode="calm" /></Frame>
            <Frame title="Issue panel, no area" width={360}><IssuePanelScreen mode="unmapped" /></Frame>
          </div>
          <Frame title="Your Jira while it is read"><MapEmptyScreen state="loading" /></Frame>
          <Frame title="Your Jira with nothing to map"><MapEmptyScreen state="empty" /></Frame>
          <Frame title="Map on a phone width" width={390}><MapScreen forceOrientation="down" /></Frame>
        </Section>

        <Section id="object" title="The Sounding">
          <Frame title="Checkout selected">
            <div className="kit-pad"><Sounding areas={journey} selectedId={sel} onSelect={setSel} previousLabel="Q2" height={360} /><SoundingKey previousLabel="Q2" /></div>
          </Frame>
          <div className="kit-row">
            <Frame title="Loading"><div className="kit-pad"><Sounding areas={journey} state="loading" stage="Reading status history, 412 of 980 issues" height={240} /></div></Frame>
            <Frame title="Empty"><div className="kit-pad"><Sounding areas={journey} state="empty" height={240} empty={<p className="ut-body">No bugs or incidents closed in the last 30 days</p>} /></div></Frame>
          </div>
          <Frame title="A leak in two parts" note="feature tax hatched at the bottom of the trench; areas with too few features say so instead of a multiplier">
            <div className="kit-pad"><Sounding areas={withParts} selectedId="payments" previousLabel="Q2" height={360} /><SoundingKey previousLabel="Q2" parts /></div>
          </Frame>
          <Frame title="No previous period" note="no tide marks, and the key leaves them out">
            <div className="kit-pad"><Sounding areas={noPrevious} selectedId="payments" height={300} /><SoundingKey parts previous={false} /></div>
          </Frame>
          <div className="kit-row">
            <Frame title="On its side, narrow containers" width={390}><div className="kit-pad"><Sounding areas={journey} selectedId="payments" orientation="down" /></div></Frame>
            <Frame title="Strip for small places" width={360}><div className="kit-pad"><Sounding areas={journey} selectedId="payments" mini height={56} /></div></Frame>
          </div>
        </Section>

        <Section id="controls" title="Controls">
          <div className="kit-grid">
            {(['primary', 'secondary', 'quiet'] as const).map((v) => (
              <div key={v} className="kit-states">
                <span className="ut-label kit-states__h">{v}</span>
                <Button variant={v}>{v === 'primary' ? 'Build the case' : v === 'secondary' ? 'See all 15 issues' : 'Cancel'}</Button>
                <Button variant={v} data-demo="hover">Hover</Button>
                <Button variant={v} data-demo="focus">Focus</Button>
                <Button variant={v} data-demo="press">Pressed</Button>
                <Button variant={v} pending={v === 'primary' ? 'Creating the epic' : 'Loading'}>x</Button>
                <Button variant={v} disabled reason={v === 'primary' ? 'Only Jira admins can create epics in PAY' : undefined}>Disabled</Button>
              </div>
            ))}
          </div>
          <div className="kit-grid kit-grid--2">
            <div className="kit-states">
              <span className="ut-label kit-states__h">Period</span>
              <PeriodPicker options={PERIODS} value={period} onChange={setPeriod} />
              <div style={{ height: 210 }}><PeriodPicker options={PERIODS} value={period} onChange={setPeriod} defaultOpen /></div>
            </div>
            <div className="kit-states">
              <span className="ut-label kit-states__h">Whose data</span>
              <Segmented label="Whose data" value={src} onChange={setSrc} options={[{ id: 'sample', label: 'Sample store' }, { id: 'mine', label: 'Your Jira' }]} />
              <span className="ut-label kit-states__h">Links and keys</span>
              <p className="ut-body">Open <TextLink>Payments in Undertow</TextLink> or the issue <IssueKey k="PAY-412" />.</p>
              <p className="ut-body"><span className="ut-link" data-demo="hover">Link on hover</span></p>
            </div>
          </div>
          <div className="kit-grid kit-grid--3">
            <Field label="Hourly cost" prefix="$" suffix="per hour" value="" onChange={() => {}} placeholder="85" hint="Leave empty to show hours only." />
            <div data-demo="focus" className="ut-field" style={{ outline: 'none' }}>
              <Field label="Hourly cost, focused" prefix="$" suffix="per hour" value={field} onChange={setField} hint="The page will show $18,020 next to 212 hours." />
            </div>
            <Field label="Hourly cost, wrong" prefix="$" suffix="per hour" value="85 usd" onChange={() => {}} error="Enter the hourly cost as a number, for example 85" />
          </div>
          <div className="kit-grid kit-grid--2">
            <ChoiceList label="Area source" value={choice} onChange={setChoice} options={[
              { id: 'a', title: 'Components', note: 'Payments, Checkout, Search and 3 more' },
              { id: 'b', title: 'Labels', note: 'Teams often label by service' },
            ]} />
            <div className="kit-states">
              <Notice icon={<IconInfo />} title="Hours here are partly estimated">
                Notifications has no worklogs, so its 61 hours come from the time its issues spent in progress statuses.
              </Notice>
              <Notice tone="problem" icon={<IconAlert />} title="Couldn't read worklogs for SRCH" action={<Button variant="secondary">Try again</Button>}>
                Jira answered that you can't see worklogs in this project. The map shows Search from time in status until you can.
              </Notice>
            </div>
          </div>
          <div className="kit-icons" aria-label="Icon family">
            {Object.entries(Ic).filter(([n]) => n.startsWith('Icon')).map(([n, C]) => {
              const Comp = C as (p: { size?: number }) => JSX.Element;
              return (
                <span key={n} className="kit-icon" title={n}>
                  <Comp size={20} />
                  <span className="ut-small">{n.replace('Icon', '')}</span>
                </span>
              );
            })}
          </div>
        </Section>

        <Section id="figures" title="Figures and receipts">
          <div className="kit-grid kit-grid--3">
            <Figure size="xl" value={pay.lostHours} caption="lost to bugs, incidents and reopened work" compare={{ value: pay.previousLostHours ?? 0, label: 'Q2' }} loggedShare={pay.loggedShare} onOpen={() => {}} openLabel="Open the issues" />
            <Figure size="l" value={ntf.lostHours} caption="lost in Notifications" compare={{ value: ntf.previousLostHours ?? 0, label: 'Q2' }} loggedShare={ntf.loggedShare} />
            <Figure size="m" value={47} caption="lost in Auth" compare={{ value: 46, label: 'Q2' }} loggedShare={1} />
          </div>
          <div className="kit-row">
            <Frame title="Receipts in a wide column"><div className="kit-pad"><Receipts area={pay} limit={3} /></div></Frame>
            <Frame title="Receipts in a narrow column" width={400}><div className="kit-pad"><Receipts area={ntf} /></div></Frame>
          </div>
        </Section>

        <Section id="brand" title="Mark and icon">
          <div className="kit-brand">
            <div className="kit-brand__lockup"><Logo height={64} /></div>
            <div className="kit-brand__sizes">
              {[16, 24, 32, 64].map((s) => <Mark key={s} size={s} title={`Mark at ${s} px`} />)}
              <span className="kit-brand__rev"><Mark size={40} /></span>
              <span className="kit-brand__flare"><Mark size={40} /></span>
            </div>
            <div className="kit-brand__sizes">
              {[24, 48, 96].map((s) => <AppIcon key={s} size={s} />)}
              <AppIcon size={48} mono />
            </div>
          </div>
        </Section>

        <Section id="tokens" title="Tokens">
          <Tokens theme={theme} />
          <div className="kit-type">
            {TYPE.map(([cls, spec, sample]) => (
              <div key={cls} className="kit-type__row">
                <span className="ut-small">{spec}</span>
                <span className={cls}>{sample}</span>
              </div>
            ))}
          </div>
        </Section>
      </main>
    </div>
  );
}
