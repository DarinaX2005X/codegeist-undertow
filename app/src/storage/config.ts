// Which settings a dataset is analysed with, and the fingerprint that says whether a stored snapshot still fits them.
import { canonicalJson, cmp, hashHex } from '../engine/util';
import type { DatasetId, Settings } from '../engine/types';
import { sampleSettings } from '../sample';

/**
 * The sample is always read with its own settings (areas from components, the usual kinds), so a judge's settings
 * never change the sample's numbers. The user's rate and currency still apply, so "money" shows on it too.
 */
export function settingsFor(dataset: DatasetId, user: Settings): Settings {
  if (dataset === 'site') return user;
  const s = sampleSettings();
  return { ...s, ...(user.hourlyRate ? { hourlyRate: user.hourlyRate } : {}), ...(user.currency ? { currency: user.currency } : {}), afterWindowWeeks: user.afterWindowWeeks, defaultPeriod: user.defaultPeriod };
}

/** Everything in settings that changes what the map says. Not the after-window or the default period. */
export function settingsHash(s: Settings): string {
  return hashHex(
    canonicalJson({
      areaSource: s.areaSource,
      labelPrefix: s.labelPrefix ?? null,
      areaLabels: [...(s.areaLabels ?? [])].sort(cmp),
      kindMap: s.kindMap,
      hourlyRate: s.hourlyRate ?? null,
    }),
  );
}
