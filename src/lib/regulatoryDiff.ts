import type { RegulatoryChangeRecord } from '../types/aegis.ts';
import type { MonitoredUpdateCandidate } from './aegisApi.ts';

export type ComparableRegulatoryItem = Pick<
  RegulatoryChangeRecord | MonitoredUpdateCandidate,
  | 'title'
  | 'authority'
  | 'jurisdiction'
  | 'changeType'
  | 'publicationDate'
  | 'summary'
  | 'explanation'
  | 'supportingEvidence'
  | 'confidence'
  | 'sourceUrl'
> & {
  id?: string;
  humanVerificationStatus?: string;
  retrievedAt?: string;
};

export interface RegulatoryFieldDiff {
  field: string;
  previous: string;
  current: string;
  changed: boolean;
}

export interface TextChangeToken {
  kind: 'same' | 'added' | 'removed';
  text: string;
}

export interface RegulatoryComparisonResult {
  hasPrevious: boolean;
  previousTitle: string;
  currentTitle: string;
  previousDate: string;
  currentDate: string;
  changeCount: number;
  fieldDiffs: RegulatoryFieldDiff[];
  summaryAddedTerms: string[];
  summaryRemovedTerms: string[];
  evidenceAdded: string[];
  evidenceRemoved: string[];
  tokens: TextChangeToken[];
  note: string;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were',
  'have', 'has', 'had', 'not', 'but', 'all', 'any', 'can', 'will', 'may',
  'into', 'onto', 'upon', 'per', 'under', 'over', 'also', 'been', 'its',
]);

function normalizeText(value: string | undefined | null): string {
  return (value || '').trim().replace(/\s+/g, ' ');
}

function tokenizeWords(text: string): string[] {
  return normalizeText(text)
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

function wordDiffTokens(prevText: string, currText: string): TextChangeToken[] {
  const prevWords = normalizeText(prevText).split(/\s+/).filter(Boolean).slice(0, 80);
  const currWords = normalizeText(currText).split(/\s+/).filter(Boolean).slice(0, 80);

  if (prevWords.length === 0 && currWords.length === 0) return [];
  if (prevWords.length === 0) return currWords.map((text) => ({ kind: 'added', text }));
  if (currWords.length === 0) return prevWords.map((text) => ({ kind: 'removed', text }));

  // Simple bounded LCS for deterministic word-level comparison (no external deps).
  const m = prevWords.length;
  const n = currWords.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      if (prevWords[i - 1].toLowerCase() === currWords[j - 1].toLowerCase()) {
        dp[i][j] = dp[i - 1][j - 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
      }
    }
  }

  const out: TextChangeToken[] = [];
  let i = m;
  let j = n;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && prevWords[i - 1].toLowerCase() === currWords[j - 1].toLowerCase()) {
      out.push({ kind: 'same', text: currWords[j - 1] });
      i -= 1;
      j -= 1;
    } else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) {
      out.push({ kind: 'added', text: currWords[j - 1] });
      j -= 1;
    } else {
      out.push({ kind: 'removed', text: prevWords[i - 1] });
      i -= 1;
    }
  }
  return out.reverse();
}

/**
 * Finds the best prior saved regulatory update matching the same authority & jurisdiction
 * so new circulars/amendments can be compared side-by-side without fabricating history.
 */
export function findClosestPreviousUpdate(
  current: ComparableRegulatoryItem,
  history: RegulatoryChangeRecord[]
): RegulatoryChangeRecord | null {
  const authLower = normalizeText(current.authority).toLowerCase();
  const jurLower = normalizeText(current.jurisdiction).toLowerCase();
  const currTitleLower = normalizeText(current.title).toLowerCase();
  const currTokens = new Set(tokenizeWords(`${current.title} ${current.summary}`));

  let best: RegulatoryChangeRecord | null = null;
  let bestScore = 0;

  for (const cand of history) {
    if (current.id && cand.id === current.id) continue;
    const candTitleLower = normalizeText(cand.title).toLowerCase();
    // Skip exact duplicate title+date
    if (candTitleLower === currTitleLower && cand.publicationDate === current.publicationDate) {
      continue;
    }

    let score = 0;
    if (authLower && normalizeText(cand.authority).toLowerCase() === authLower) score += 4;
    if (jurLower && normalizeText(cand.jurisdiction).toLowerCase() === jurLower) score += 2;
    if (cand.changeType === current.changeType) score += 1;

    const candTokens = tokenizeWords(`${cand.title} ${cand.summary}`);
    let overlap = 0;
    for (const tok of candTokens) {
      if (currTokens.has(tok)) overlap += 1;
    }
    score += Math.min(overlap, 5);

    if (score >= 4 && score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  return best;
}

/**
 * Deterministic previous-versus-current regulatory change comparator.
 * Compares only fields explicitly present in the provided records.
 */
export function compareRegulatoryUpdates(
  previous: ComparableRegulatoryItem | null,
  current: ComparableRegulatoryItem
): RegulatoryComparisonResult {
  if (!previous) {
    return {
      hasPrevious: false,
      previousTitle: 'No prior baseline record matched',
      currentTitle: normalizeText(current.title),
      previousDate: '—',
      currentDate: normalizeText(current.publicationDate) || 'Unspecified',
      changeCount: 0,
      fieldDiffs: [],
      summaryAddedTerms: [],
      summaryRemovedTerms: [],
      evidenceAdded: current.supportingEvidence || [],
      evidenceRemoved: [],
      tokens: [],
      note: 'No earlier saved record from the same authority/jurisdiction was matched. Save this record as a baseline or manually pick another saved update to compare.',
    };
  }

  const fields: Array<[string, string, string]> = [
    ['Title', normalizeText(previous.title), normalizeText(current.title)],
    ['Authority', normalizeText(previous.authority), normalizeText(current.authority)],
    ['Jurisdiction', normalizeText(previous.jurisdiction), normalizeText(current.jurisdiction)],
    [
      'Change Type',
      normalizeText(previous.changeType).replace(/_/g, ' '),
      normalizeText(current.changeType).replace(/_/g, ' '),
    ],
    [
      'Publication Date',
      normalizeText(previous.publicationDate) || 'Unspecified',
      normalizeText(current.publicationDate) || 'Unspecified',
    ],
    ['Confidence', normalizeText(previous.confidence), normalizeText(current.confidence)],
    [
      'Verification',
      normalizeText(previous.humanVerificationStatus || 'pending_human_review').replace(/_/g, ' '),
      normalizeText(current.humanVerificationStatus || 'pending_human_review').replace(/_/g, ' '),
    ],
    ['Summary', normalizeText(previous.summary), normalizeText(current.summary)],
  ];

  const fieldDiffs: RegulatoryFieldDiff[] = fields.map(([field, prevVal, currVal]) => ({
    field,
    previous: prevVal,
    current: currVal,
    changed: prevVal.toLowerCase() !== currVal.toLowerCase(),
  }));

  const prevTerms = new Set(tokenizeWords(previous.summary));
  const currTerms = new Set(tokenizeWords(current.summary));
  const summaryAddedTerms = Array.from(currTerms).filter((t) => !prevTerms.has(t)).slice(0, 12);
  const summaryRemovedTerms = Array.from(prevTerms).filter((t) => !currTerms.has(t)).slice(0, 12);

  const prevEv = new Set((previous.supportingEvidence || []).map((e) => normalizeText(e)));
  const currEv = new Set((current.supportingEvidence || []).map((e) => normalizeText(e)));
  const evidenceAdded = Array.from(currEv).filter((e) => e && !prevEv.has(e));
  const evidenceRemoved = Array.from(prevEv).filter((e) => e && !currEv.has(e));

  const changeCount =
    fieldDiffs.filter((f) => f.changed).length +
    (evidenceAdded.length > 0 || evidenceRemoved.length > 0 ? 1 : 0);

  return {
    hasPrevious: true,
    previousTitle: normalizeText(previous.title),
    currentTitle: normalizeText(current.title),
    previousDate: normalizeText(previous.publicationDate) || 'Unspecified',
    currentDate: normalizeText(current.publicationDate) || 'Unspecified',
    changeCount,
    fieldDiffs,
    summaryAddedTerms,
    summaryRemovedTerms,
    evidenceAdded,
    evidenceRemoved,
    tokens: wordDiffTokens(previous.summary, current.summary),
    note:
      changeCount === 0
        ? 'No textual or metadata differences detected between the selected baseline and current update.'
        : `${changeCount} field${changeCount === 1 ? '' : 's'} differ between baseline and current record. Always confirm final wording on the official regulator portal.`,
  };
}
