import { getTodayUtcIso, parseStrictUtcDate } from './veritasEngine';
import type {
  ComplianceDeadline,
  Organisation,
  RegulatoryChangeRecord,
  RiskItem,
  SmartNotification,
  VeritasCase,
} from '../types/aegis';

export interface NotificationInputs {
  deadlines: ComplianceDeadline[];
  cases: VeritasCase[];
  risks: RiskItem[];
  regulatoryUpdates: RegulatoryChangeRecord[];
  organisations: Organisation[];
  activeOrgId?: string;
  alertWindowDays?: number;
  referenceDateIso?: string;
}

export function generateSmartNotifications(inputs: NotificationInputs): SmartNotification[] {
  const alertWindowDays = inputs.alertWindowDays ?? 7;
  const orgFilter = inputs.activeOrgId && inputs.activeOrgId !== 'all' ? inputs.activeOrgId : null;
  const refIso = inputs.referenceDateIso || getTodayUtcIso();
  const refDate = parseStrictUtcDate(refIso);
  const refMs = refDate ? refDate.utcMs : Date.now();
  const MS_PER_DAY = 86_400_000;
  const notifications: SmartNotification[] = [];
  const seen = new Set<string>();

  const pushUnique = (item: SmartNotification) => {
    if (seen.has(item.id)) return;
    seen.add(item.id);
    notifications.push(item);
  };

  // 1. Overdue and upcoming deadlines
  for (const dl of inputs.deadlines) {
    if (dl.status !== 'open') continue;
    const due = parseStrictUtcDate(dl.dueDate);
    if (!due) continue;
    const daysRemaining = Math.round((due.utcMs - refMs) / MS_PER_DAY);
    if (daysRemaining < 0) {
      const overdueDays = Math.abs(daysRemaining);
      pushUnique({
        id: `notif-overdue-${dl.id}`,
        category: 'deadline_overdue',
        severity: 'high',
        title: `Overdue deadline: ${dl.title}`,
        message: `${dl.authority} filing was due ${dl.dueDate} (${overdueDays} day${overdueDays === 1 ? '' : 's'} overdue as of ${refIso} UTC).`,
        targetModule: 'chronos',
        targetEntityId: dl.id,
        timestampIso: dl.dueDate,
        actionLabel: 'Verify in CHRONOS',
        dataOrigin: dl.dataOrigin,
        sourceModule: 'CHRONOS',
        evaluationDate: refIso,
        humanActionRequired: true,
      });
    } else if (daysRemaining <= alertWindowDays) {
      pushUnique({
        id: `notif-upcoming-${dl.id}`,
        category: 'deadline_upcoming',
        severity: daysRemaining <= 2 ? 'high' : 'medium',
        title: `Upcoming deadline (${daysRemaining === 0 ? 'today' : `${daysRemaining}d`}): ${dl.title}`,
        message: `${dl.authority} · Due ${dl.dueDate} (${dl.jurisdiction}).`,
        targetModule: 'chronos',
        targetEntityId: dl.id,
        timestampIso: dl.dueDate,
        actionLabel: 'View Deadline',
        dataOrigin: dl.dataOrigin,
        sourceModule: 'CHRONOS',
        evaluationDate: refIso,
        humanActionRequired: true,
      });
    }
  }

  // 2. Pending human approvals (VERITAS Under Review)
  for (const c of inputs.cases) {
    if (orgFilter && c.orgId && c.orgId !== orgFilter) continue;
    if (c.status === 'Under Review') {
      pushUnique({
        id: `notif-approval-${c.id}`,
        category: 'pending_approval',
        severity: c.severity === 'high' ? 'high' : 'medium',
        title: `Pending approval: ${c.caseNumber}`,
        message: `${c.title} (${c.entityName}) is awaiting human reviewer decision.`,
        targetModule: 'veritas',
        targetEntityId: c.id,
        orgId: c.orgId,
        timestampIso: typeof c.updatedAt === 'string' ? c.updatedAt : new Date().toISOString(),
        actionLabel: 'Review Approval',
        dataOrigin: c.dataOrigin,
        sourceModule: 'VERITAS',
        evaluationDate: refIso,
        humanActionRequired: true,
      });
    }
  }

  // 3. New regulatory changes affecting organisations
  for (const u of inputs.regulatoryUpdates) {
    if (u.humanVerificationStatus === 'dismissed') continue;
    if (orgFilter && u.affectedOrgIds.length > 0 && !u.affectedOrgIds.includes(orgFilter)) continue;
    const matchedOrgs = inputs.organisations
      .filter((o) => u.affectedOrgIds.includes(o.id))
      .map((o) => o.name);
    pushUnique({
      id: `notif-reg-${u.id}`,
      category: 'regulatory_change',
      severity: u.changeType === 'deadline_notice' ? 'high' : 'medium',
      title: `Regulatory update: ${u.title}`,
      message: `${u.authority} (${u.publicationDate})${matchedOrgs.length > 0 ? ` · Affects: ${matchedOrgs.slice(0, 2).join(', ')}` : ''}.`,
      targetModule: 'regulus',
      targetEntityId: u.id,
      timestampIso: u.retrievedAt || u.publicationDate,
      actionLabel: 'Inspect Update',
      dataOrigin: u.dataOrigin,
      sourceModule: 'REGULUS',
      evaluationDate: refIso,
      humanActionRequired: u.humanVerificationStatus === 'pending_human_review',
    });
  }

  // 4. High-priority risks from SENTINEL (deep-linked to authoritative source module)
  for (const r of inputs.risks) {
    if (r.severity !== 'high') continue;
    // Avoid duplicating pure overdue deadline alert with identical source deadline
    if (r.source === 'CHRONOS' && r.title.toLowerCase().includes('overdue')) continue;
    let targetModule = 'sentinel';
    let targetEntityId: string | undefined = r.linkedCaseId;
    let actionLabel = 'Open SENTINEL';

    if (r.source === 'VERITAS' && r.linkedCaseId) {
      targetModule = 'veritas';
      targetEntityId = r.linkedCaseId;
      actionLabel = 'Inspect Case';
    } else if (r.source === 'REGULUS' && r.linkedPolicyId) {
      targetModule = 'regulus';
      targetEntityId = r.linkedPolicyId;
      actionLabel = 'Inspect Policy';
    } else if (r.source === 'CHRONOS' && r.linkedDeadlineId) {
      targetModule = 'chronos';
      targetEntityId = r.linkedDeadlineId;
      actionLabel = 'Inspect Deadline';
    }

    pushUnique({
      id: `notif-risk-${r.id}`,
      category: 'high_risk',
      severity: 'high',
      title: `High-priority risk: ${r.title}`,
      message: `${r.source} — ${r.summary}`,
      targetModule,
      targetEntityId,
      timestampIso: new Date().toISOString(),
      actionLabel,
      dataOrigin: r.dataOrigin,
      sourceModule: `${r.source} → SENTINEL`,
      evaluationDate: r.evaluationDate || refIso,
      humanActionRequired: true,
    });
  }

  const severityRank: Record<string, number> = { high: 0, medium: 1, low: 2 };
  const categoryRank: Record<string, number> = {
    deadline_overdue: 0,
    pending_approval: 1,
    high_risk: 2,
    deadline_upcoming: 3,
    regulatory_change: 4,
  };

  return notifications.sort((a, b) => {
    const sDiff = (severityRank[a.severity] ?? 3) - (severityRank[b.severity] ?? 3);
    if (sDiff !== 0) return sDiff;
    return (categoryRank[a.category] ?? 5) - (categoryRank[b.category] ?? 5);
  });
}

export function matchAffectedOrganisations(
  update: { state?: string; jurisdiction?: string; industry?: string; affectedIndustries?: string[] },
  organisations: Organisation[]
): string[] {
  const updState = (update.state || '').toLowerCase();
  const updJur = (update.jurisdiction || '').toLowerCase();
  const updIndustries = [
    update.industry || '',
    ...(update.affectedIndustries || []),
  ]
    .map((s) => s.toLowerCase().trim())
    .filter(Boolean);

  const isPanIndia =
    updState === 'all' ||
    updState === 'central' ||
    updState === 'india' ||
    updJur.includes('central') ||
    updJur.includes('pan-india') ||
    updJur.includes('all india');

  return organisations
    .filter((org) => {
      const orgState = (org.state || '').toLowerCase();
      const orgJur = (org.jurisdiction || '').toLowerCase();
      const orgInd = (org.industry || '').toLowerCase();
      const stateMatch =
        isPanIndia ||
        !updState ||
        (orgState && (updState.includes(orgState) || orgState.includes(updState))) ||
        (orgJur && updState && orgJur.includes(updState));
      const industryMatch =
        updIndustries.length === 0 ||
        updIndustries.some((ind) => ind === 'general' || ind === 'all' || (orgInd && (orgInd.includes(ind) || ind.includes(orgInd))));
      return stateMatch && industryMatch;
    })
    .map((o) => o.id);
}
