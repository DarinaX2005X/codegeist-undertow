/*
  Kit fixture shaped like what the engine returns for one period.
  Only the issues are typed by hand; every total, share, ordering and
  multiplier on the kit page is derived from them in derive.ts.
  The product engine owns the real computation; this file only gives the
  components believable material.
*/

export type Basis = 'logged' | 'estimated';
/* 'feature': the hours a finished feature took beyond the product median, the feature-tax part of a leak */
export type LossKind = 'bug' | 'incident' | 'reopened' | 'feature';

export interface LossIssue {
  key: string;
  summary: string;
  kind: LossKind;
  hours: number;
  basis: Basis;
  status: string;
  resolved?: string; // ISO date
  reopenedTimes?: number;
}

export interface FeatureIssue {
  key: string;
  summary: string;
  hours: number;
  basis: Basis;
}

export interface AreaInput {
  id: string;
  name: string;
  projectKey: string;
  lead?: string;
  previousLostHours: number; // from last period's snapshot
  issues: LossIssue[];
  features: FeatureIssue[];
}

export interface Period {
  id: string;
  label: string;
  range: string;
  weeks: number;
  previousLabel: string;
}

export const PERIODS: Period[] = [
  { id: 'last-30', label: 'Last 30 days', range: 'Nov 13 – Dec 12, 2026', weeks: 4.3, previousLabel: 'the 30 days before' },
  { id: 'q4', label: 'This quarter', range: 'Oct 1 – Dec 12, 2026', weeks: 10.3, previousLabel: 'the same weeks of Q3' },
  { id: 'q3', label: 'Last quarter', range: 'Jul 1 – Sep 30, 2026', weeks: 13, previousLabel: 'Q2' },
  { id: '6m', label: 'Last 6 months', range: 'Jun 13 – Dec 12, 2026', weeks: 26, previousLabel: 'the 6 months before' },
];

export const SAMPLE_PERIOD = PERIODS[2];

export const PRODUCT_FEATURE_MEDIAN_HOURS = 13.5;

export const AREAS: AreaInput[] = [
  {
    id: 'payments',
    name: 'Payments',
    projectKey: 'PAY',
    lead: 'Marta Kowalczyk',
    previousLostHours: 168,
    issues: [
      { key: 'PAY-412', summary: 'Duplicate charge when the 3-D Secure window is closed and reopened', kind: 'bug', hours: 31, basis: 'logged', status: 'Done', resolved: '2026-08-14' },
      { key: 'PAY-398', summary: 'Refund webhook processed twice after a provider retry', kind: 'bug', hours: 24, basis: 'logged', status: 'Done', resolved: '2026-07-22' },
      { key: 'OPS-1182', summary: 'Card payments failing for 41 minutes, provider timeout', kind: 'incident', hours: 22, basis: 'logged', status: 'Resolved', resolved: '2026-09-03' },
      { key: 'PAY-388', summary: 'Retry job marks failed charges as paid', kind: 'reopened', hours: 19, basis: 'logged', status: 'Done', resolved: '2026-09-18', reopenedTimes: 2 },
      { key: 'PAY-419', summary: 'Payout report totals differ from the ledger for partial refunds', kind: 'bug', hours: 16, basis: 'logged', status: 'Done', resolved: '2026-08-29' },
      { key: 'PAY-431', summary: 'Saved card not shown for customers migrated from the old vault', kind: 'bug', hours: 14.5, basis: 'estimated', status: 'Done', resolved: '2026-09-09' },
      { key: 'OPS-1207', summary: 'Webhook queue backlog delayed order confirmations by 3 hours', kind: 'incident', hours: 13.5, basis: 'estimated', status: 'Resolved', resolved: '2026-09-21' },
      { key: 'PAY-402', summary: 'Idempotency key ignored on mobile clients', kind: 'reopened', hours: 12.5, basis: 'estimated', status: 'Done', resolved: '2026-08-07', reopenedTimes: 1 },
      { key: 'PAY-405', summary: 'Rounding off by one cent on split payments in EUR', kind: 'bug', hours: 11, basis: 'logged', status: 'Done', resolved: '2026-07-30' },
      { key: 'PAY-438', summary: 'Partial capture fails for orders over 10,000 JPY', kind: 'bug', hours: 10, basis: 'estimated', status: 'In review' },
      { key: 'OPS-1241', summary: 'Card authorisation rate dropped to 71% in Germany', kind: 'incident', hours: 9, basis: 'logged', status: 'Resolved', resolved: '2026-09-27' },
      { key: 'PAY-447', summary: 'Apple Pay button missing on Safari 18 after the SDK update', kind: 'bug', hours: 8.5, basis: 'estimated', status: 'Done', resolved: '2026-09-25' },
      { key: 'OPS-1263', summary: 'Refunds stuck in pending after provider maintenance', kind: 'incident', hours: 8, basis: 'estimated', status: 'Resolved', resolved: '2026-09-29' },
      { key: 'PAY-426', summary: 'Invoice PDF shows the wrong VAT number after an edit', kind: 'reopened', hours: 7, basis: 'logged', status: 'Done', resolved: '2026-09-12', reopenedTimes: 1 },
      { key: 'PAY-409', summary: 'Tax line missing on receipts for business customers', kind: 'bug', hours: 6, basis: 'logged', status: 'Done', resolved: '2026-07-17' },
    ],
    features: [
      { key: 'PAY-415', summary: 'Add Klarna as a payment method', hours: 46, basis: 'logged' },
      { key: 'PAY-444', summary: 'Pay by link for business invoices', hours: 38, basis: 'logged' },
      { key: 'PAY-421', summary: 'Let support issue partial refunds', hours: 31, basis: 'estimated' },
      { key: 'PAY-433', summary: 'Show saved cards on the order page', hours: 29, basis: 'logged' },
      { key: 'PAY-440', summary: 'Export payouts as CSV', hours: 18, basis: 'logged' },
    ],
  },
  {
    id: 'checkout',
    name: 'Checkout',
    projectKey: 'CHK',
    previousLostHours: 141,
    issues: [
      { key: 'OPS-1195', summary: 'Checkout page returned 502 during the August sale', kind: 'incident', hours: 31, basis: 'logged', status: 'Resolved' },
      { key: 'CHK-871', summary: 'Promo code applied twice when the cart is edited in another tab', kind: 'bug', hours: 26, basis: 'logged', status: 'Done' },
      { key: 'CHK-889', summary: 'Guest checkout loses the cart after a session refresh', kind: 'reopened', hours: 22, basis: 'logged', status: 'Done', reopenedTimes: 1 },
      { key: 'CHK-902', summary: 'Shipping options reset after address autocomplete', kind: 'bug', hours: 18, basis: 'estimated', status: 'Done' },
      { key: 'CHK-915', summary: 'Gift card balance not refreshed after partial use', kind: 'bug', hours: 15, basis: 'estimated', status: 'Done' },
      { key: 'CHK-880', summary: 'Order summary shows old prices after a currency switch', kind: 'bug', hours: 12, basis: 'logged', status: 'Done' },
      { key: 'CHK-923', summary: 'Delivery date picker allows Sundays in Poland', kind: 'bug', hours: 10, basis: 'estimated', status: 'In progress' },
    ],
    features: [
      { key: 'CHK-890', summary: 'One-page checkout for returning customers', hours: 34, basis: 'logged' },
      { key: 'CHK-905', summary: 'Pick-up points on the shipping step', hours: 21.5, basis: 'logged' },
      { key: 'CHK-911', summary: 'Address autocomplete for the UK', hours: 12, basis: 'estimated' },
    ],
  },
  {
    id: 'search',
    name: 'Search',
    projectKey: 'SRCH',
    previousLostHours: 52,
    issues: [
      { key: 'SRCH-335', summary: 'Sorting by price ignores sale prices', kind: 'bug', hours: 22, basis: 'estimated', status: 'Done' },
      { key: 'SRCH-311', summary: 'Results missing for products added in the last hour', kind: 'bug', hours: 21, basis: 'logged', status: 'Done' },
      { key: 'OPS-1230', summary: 'Search index rebuild stuck for two hours', kind: 'incident', hours: 19, basis: 'logged', status: 'Resolved' },
      { key: 'SRCH-327', summary: 'Typo tolerance returns unrelated brands', kind: 'bug', hours: 14, basis: 'estimated', status: 'Done' },
      { key: 'SRCH-318', summary: 'Filters reset when going back from a product page', kind: 'reopened', hours: 12, basis: 'logged', status: 'Done', reopenedTimes: 1 },
    ],
    features: [
      { key: 'SRCH-320', summary: 'Search suggestions with categories', hours: 16, basis: 'logged' },
      { key: 'SRCH-331', summary: 'Synonyms managed by the content team', hours: 19, basis: 'logged' },
      { key: 'SRCH-338', summary: 'Recent searches on mobile', hours: 9, basis: 'estimated' },
    ],
  },
  {
    id: 'notifications',
    name: 'Notifications',
    projectKey: 'NTF',
    previousLostHours: 70,
    issues: [
      { key: 'NTF-219', summary: 'Push notifications not delivered on Android 15', kind: 'bug', hours: 21, basis: 'estimated', status: 'Done' },
      { key: 'NTF-204', summary: 'Order shipped email sent twice', kind: 'bug', hours: 17, basis: 'estimated', status: 'Done' },
      { key: 'NTF-226', summary: 'SMS sent in English to customers with a Polish locale', kind: 'bug', hours: 14, basis: 'estimated', status: 'Done' },
      { key: 'NTF-211', summary: 'Unsubscribe link opens a 404 for old campaigns', kind: 'reopened', hours: 9, basis: 'logged', status: 'Done', reopenedTimes: 1 },
    ],
    features: [
      { key: 'NTF-215', summary: 'Quiet hours for push notifications', hours: 15, basis: 'estimated' },
      { key: 'NTF-222', summary: 'Back-in-stock alerts', hours: 17, basis: 'estimated' },
      { key: 'NTF-228', summary: 'Email preview in the admin', hours: 11, basis: 'logged' },
    ],
  },
  {
    id: 'auth',
    name: 'Auth',
    projectKey: 'AUTH',
    previousLostHours: 39,
    issues: [
      { key: 'AUTH-102', summary: 'SSO users logged out every 15 minutes', kind: 'reopened', hours: 18, basis: 'logged', status: 'Done', reopenedTimes: 2 },
      { key: 'AUTH-96', summary: 'Password reset link expires before the email arrives', kind: 'bug', hours: 15, basis: 'logged', status: 'Done' },
      { key: 'OPS-1219', summary: 'Login rate limiter blocked the office IP range', kind: 'incident', hours: 8, basis: 'estimated', status: 'Resolved' },
      { key: 'AUTH-109', summary: 'Two-factor code field rejects pasted codes with spaces', kind: 'bug', hours: 6, basis: 'logged', status: 'Done' },
    ],
    features: [
      { key: 'AUTH-99', summary: 'Sign in with Apple', hours: 19, basis: 'logged' },
      { key: 'AUTH-104', summary: 'Passkeys for the admin', hours: 24, basis: 'logged' },
      { key: 'AUTH-111', summary: 'Session list in account settings', hours: 14, basis: 'estimated' },
    ],
  },
  {
    id: 'onboarding',
    name: 'Onboarding',
    projectKey: 'ONB',
    previousLostHours: 31,
    issues: [
      { key: 'ONB-58', summary: 'Welcome tour restarts after every deploy', kind: 'bug', hours: 9, basis: 'estimated', status: 'Done' },
      { key: 'ONB-61', summary: 'Company size step skipped on mobile', kind: 'bug', hours: 8, basis: 'logged', status: 'Done' },
      { key: 'ONB-64', summary: 'CSV import fails on files with a byte order mark', kind: 'reopened', hours: 6, basis: 'logged', status: 'Done', reopenedTimes: 1 },
    ],
    features: [
      { key: 'ONB-60', summary: 'Invite teammates during sign-up', hours: 12, basis: 'logged' },
      { key: 'ONB-63', summary: 'Sample store for new accounts', hours: 10, basis: 'estimated' },
      { key: 'ONB-66', summary: 'Progress checklist', hours: 14, basis: 'logged' },
    ],
  },
];

/* The case the kit shows as built for Payments. */
export const SAMPLE_CASE = {
  areaId: 'payments',
  pageTitle: 'Rework case: Payments, Q3 2026',
  pageSpace: 'ENG',
  epic: { key: 'PAY-520', summary: 'Rework: payment retries, refunds and rounding' },
  stories: [
    { key: 'PAY-521', summary: 'Make charge creation idempotent across retries', hours: 40, targets: ['PAY-412', 'PAY-388', 'PAY-402'] },
    { key: 'PAY-522', summary: 'Move refund webhooks to an exactly-once queue', hours: 32, targets: ['PAY-398', 'OPS-1207', 'OPS-1263'] },
    { key: 'PAY-523', summary: 'Replace float rounding with minor-unit arithmetic', hours: 16, targets: ['PAY-405', 'PAY-419'] },
    { key: 'PAY-524', summary: 'Contract tests against the provider sandbox', hours: 24, targets: ['OPS-1182', 'OPS-1241', 'PAY-438'] },
  ],
  checkAfterWeeks: 8,
};

/* Weekly lost hours for Payments around the rework, from weekly snapshots. */
export const SAMPLE_CHECK = {
  areaId: 'payments',
  reworkDone: 'Oct 20, 2026',
  beforeWeeks: [14, 19, 12, 21, 16, 17, 15, 18, 13, 17, 20, 14, 16],
  afterWeeks: [9, 6, 4, 7, 3, 5, 4],
  reworkHours: 112,
};
