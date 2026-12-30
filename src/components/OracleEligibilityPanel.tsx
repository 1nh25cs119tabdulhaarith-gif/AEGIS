import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, CalendarPlus, CheckCircle2, CircleDashed, ExternalLink, Loader2 } from 'lucide-react';
import type { User } from 'firebase/auth';
import {
  INDIAN_STATES,
  type BusinessProfileInput,
  type CaseDocument,
  type ComplianceDeadline,
  type EntityStructure,
  type Organisation,
} from '../types/aegis';
import {
  evaluateEligibilityRules,
  matchRequiredDocumentsAgainstVault,
} from '../lib/complianceEngine';
import { createComplianceDeadline } from '../lib/veritasStore';
import type { ModuleSlug } from '../lib/modules';

interface OracleEligibilityPanelProps {
  organisations: Organisation[];
  documentsByCase?: Record<string, CaseDocument[]>;
  deadlines?: ComplianceDeadline[];
  user?: User | null;
  onRefresh?: () => Promise<void>;
  onRequireAuth?: () => void;
  onOpenModule?: (slug: ModuleSlug) => void;
  onInspectCase?: (caseId: string) => void;
  onAuditEvent?: (event: {
    category: 'data_modification';
    module: string;
    action: string;
    entityRef: string;
    details: string;
  }) => void;
}

export function OracleEligibilityPanel({
  organisations,
  documentsByCase = {},
  deadlines = [],
  user = null,
  onRefresh,
  onRequireAuth,
  onOpenModule,
  onInspectCase,
  onAuditEvent,
}: OracleEligibilityPanelProps) {
  const [selectedOrgId, setSelectedOrgId] = useState<string>('');
  const [profile, setProfile] = useState<BusinessProfileInput>({
    entityName: '',
    primaryState: 'Karnataka',
    operatingStates: [],
    entityType: 'private_limited',
    industry: 'Commercial Real Estate / Retail',
    annualTurnoverInr: 4_500_000,
    employeeCount: 12,
    interstateSupply: false,
    exportsGoods: false,
    handlesFood: false,
    hasPhysicalPremises: true,
    isManufacturing: false,
  });

  const [schedulingId, setSchedulingId] = useState<string | null>(null);
  const [scheduledIds, setScheduledIds] = useState<Set<string>>(new Set());
  const [actionNotice, setActionNotice] = useState('');
  const [actionError, setActionError] = useState('');

  const allVaultDocs = useMemo(
    () => Object.values(documentsByCase).flat(),
    [documentsByCase]
  );

  async function handleScheduleInChronos(rule: (typeof results)[number]) {
    if (!user) {
      onRequireAuth?.();
      return;
    }
    setSchedulingId(rule.id);
    setActionNotice('');
    setActionError('');
    try {
      const targetDate = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
      const dlId = await createComplianceDeadline(user, {
        title: `Verify ${rule.name}`,
        authority: rule.authority,
        jurisdiction: `India (${profile.primaryState})`,
        dueDate: targetDate,
        deadlineType: 'suggested',
        notes: `Flagged by ORACLE (${rule.status}): ${rule.reason}`.slice(0, 750),
        sourceUrl: rule.officialPortal,
      });
      onAuditEvent?.({
        category: 'data_modification',
        module: 'ORACLE',
        action: 'eligibility_deadline_created',
        entityRef: dlId,
        details: `Scheduled suggested CHRONOS review deadline for ${rule.name} (${profile.primaryState}).`,
      });
      setScheduledIds((prev) => new Set(prev).add(rule.id));
      await onRefresh?.();
      setActionNotice(`Added suggested review deadline for "${rule.name}" (${targetDate}) to CHRONOS.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not schedule deadline in CHRONOS.');
    } finally {
      setSchedulingId(null);
    }
  }

  function applyOrganisation(org: Organisation) {
    setSelectedOrgId(org.id);
    setProfile((prev) => ({
      ...prev,
      entityName: org.name,
      primaryState:
        org.state && INDIAN_STATES.includes(org.state as (typeof INDIAN_STATES)[number])
          ? org.state
          : prev.primaryState,
      industry: org.industry || prev.industry,
      entityType: (org.entityType as EntityStructure) || prev.entityType,
      annualTurnoverInr:
        typeof org.annualTurnoverInr === 'number' ? org.annualTurnoverInr : prev.annualTurnoverInr,
      employeeCount:
        typeof org.employeeCount === 'number' ? org.employeeCount : prev.employeeCount,
      exportsGoods: org.exportsGoods ?? prev.exportsGoods,
      handlesFood: org.handlesFood ?? prev.handlesFood,
      hasPhysicalPremises: org.hasPhysicalPremises ?? prev.hasPhysicalPremises,
    }));
  }

  useEffect(() => {
    if (!selectedOrgId && organisations.length > 0 && !profile.entityName) {
      applyOrganisation(organisations[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organisations.length]);

  const results = useMemo(() => evaluateEligibilityRules(profile), [profile]);

  const counts = {
    applicable: results.filter((r) => r.status === 'applicable').length,
    review: results.filter((r) => r.status === 'review').length,
    notTriggered: results.filter((r) => r.status === 'not_triggered').length,
  };

  function toggleOperatingState(state: string) {
    setProfile((prev) => {
      const exists = prev.operatingStates.includes(state);
      return {
        ...prev,
        operatingStates: exists
          ? prev.operatingStates.filter((s) => s !== state)
          : [...prev.operatingStates, state],
      };
    });
  }

  return (
    <div className="space-y-6">
      <section className="bg-[#0b0e15] border border-white/10 rounded-xl p-5 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#f5f5f2]">
              ORACLE Deterministic Registration Applicability
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Transparent Indian statutory threshold checks with zero AI guessing. Required documents are keyword-matched against {allVaultDocs.length} VAULT record{allVaultDocs.length === 1 ? '' : 's'}. Not legal advice.
            </p>
          </div>
          {organisations.length > 0 && (
            <select
              aria-label="Pre-fill from saved organisation workspace"
              value={selectedOrgId}
              onChange={(e) => {
                const org = organisations.find((o) => o.id === e.target.value);
                if (org) applyOrganisation(org);
              }}
              className="text-xs bg-[#0b0e15] border border-white/10 rounded-lg px-2.5 py-1.5 text-zinc-300"
            >
              <option value="">Select saved workspace…</option>
              {organisations.map((org) => (
                <option key={org.id} value={org.id}>
                  {org.name} ({org.state || org.jurisdiction})
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <label className="block space-y-1 text-xs font-medium text-zinc-300">
            <span>Primary State</span>
            <select
              value={profile.primaryState}
              onChange={(e) => setProfile({ ...profile, primaryState: e.target.value })}
              className="w-full px-3 py-2 text-sm bg-[#0b0e15] border border-white/10 rounded-lg"
            >
              {INDIAN_STATES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </label>

          <label className="block space-y-1 text-xs font-medium text-zinc-300">
            <span>Entity Structure</span>
            <select
              value={profile.entityType}
              onChange={(e) => setProfile({ ...profile, entityType: e.target.value as EntityStructure })}
              className="w-full px-3 py-2 text-sm bg-[#0b0e15] border border-white/10 rounded-lg"
            >
              <option value="proprietorship">Proprietorship</option>
              <option value="partnership">Partnership</option>
              <option value="llp">LLP</option>
              <option value="private_limited">Private Limited</option>
              <option value="public_limited">Public Limited</option>
              <option value="opc">One Person Company</option>
              <option value="trust_ngo">Trust / NGO</option>
            </select>
          </label>

          <label className="block space-y-1 text-xs font-medium text-zinc-300">
            <span>Annual Turnover (INR)</span>
            <input
              type="number"
              min={0}
              step={100000}
              value={profile.annualTurnoverInr}
              onChange={(e) =>
                setProfile({ ...profile, annualTurnoverInr: Number(e.target.value) || 0 })
              }
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-white/10 rounded-lg"
            />
          </label>

          <label className="block space-y-1 text-xs font-medium text-zinc-300">
            <span>Employees</span>
            <input
              type="number"
              min={0}
              value={profile.employeeCount}
              onChange={(e) =>
                setProfile({ ...profile, employeeCount: Math.max(0, Math.floor(Number(e.target.value) || 0)) })
              }
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-white/10 rounded-lg"
            />
          </label>
        </div>

        <label className="block space-y-1 text-xs font-medium text-zinc-300">
          <span>Industry / Business Sector</span>
          <input
            type="text"
            value={profile.industry}
            onChange={(e) => setProfile({ ...profile, industry: e.target.value })}
            placeholder="e.g., Software / SaaS, Food Processing, Retail, Manufacturing"
            className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
          />
        </label>

        <div className="space-y-2">
          <div className="text-xs font-medium text-zinc-300">Additional Operating States (Multi-state Check)</div>
          <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-zinc-300">
            {INDIAN_STATES.filter((s) => s !== profile.primaryState).map((state) => (
              <label key={state} className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={profile.operatingStates.includes(state)}
                  onChange={() => toggleOperatingState(state)}
                  className="rounded border-white/20"
                />
                {state}
              </label>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap gap-x-6 gap-y-2 pt-1 text-xs text-zinc-300">
          {[
            { key: 'hasPhysicalPremises', label: 'Physical office / warehouse / shop' },
            { key: 'interstateSupply', label: 'Interstate taxable supply' },
            { key: 'exportsGoods', label: 'Exports / imports goods' },
            { key: 'handlesFood', label: 'Handles food or beverages' },
            { key: 'isManufacturing', label: 'Manufacturing unit' },
          ].map((flag) => (
            <label key={flag.key} className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(profile[flag.key as keyof BusinessProfileInput])}
                onChange={(e) =>
                  setProfile({ ...profile, [flag.key]: e.target.checked })
                }
                className="rounded border-white/20"
              />
              {flag.label}
            </label>
          ))}
        </div>
      </section>

      {/* Summary & quick handoff bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-zinc-400 px-1">
        <span>
          <strong className="text-red-300">{counts.applicable}</strong> likely applicable ·{' '}
          <strong className="text-amber-300">{counts.review}</strong> review recommended ·{' '}
          <strong className="text-zinc-300">{counts.notTriggered}</strong> not triggered
        </span>
        {onOpenModule && (
          <div className="flex flex-wrap items-center gap-3 font-sans">
            <button
              type="button"
              onClick={() => onOpenModule('regulus')}
              className="inline-flex items-center gap-1 text-[#7da8ff] font-medium hover:underline cursor-pointer"
            >
              Research in REGULUS
              <ArrowRight className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => onOpenModule('chronos')}
              className="inline-flex items-center gap-1 text-[#7da8ff] font-medium hover:underline cursor-pointer"
            >
              Track in CHRONOS
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>

      {actionError && (
        <div className="px-3 py-2 text-xs text-red-200 bg-red-500/12 border border-red-500/35 rounded-lg">
          {actionError}
        </div>
      )}
      {actionNotice && (
        <div className="px-3 py-2 text-xs text-emerald-200 bg-emerald-500/12 border border-emerald-500/35 rounded-lg">
          {actionNotice}
        </div>
      )}

      {/* Results Table */}
      <div className="bg-[#0b0e15] border border-white/10 rounded-xl overflow-x-auto">
        <table className="w-full text-left border-collapse min-w-[880px]">
          <thead>
            <tr className="border-b border-white/10 text-xs font-medium text-zinc-400">
              <th className="px-5 py-3">Registration / Authority</th>
              <th className="px-5 py-3">Status</th>
              <th className="px-5 py-3">Rule Trigger & Rationale</th>
              <th className="px-5 py-3">Evidence Match vs. VAULT</th>
              <th className="px-5 py-3 text-right">Portal</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.09] text-sm">
            {results.map((rule) => {
              const tone =
                rule.status === 'applicable'
                  ? 'text-red-300 font-semibold'
                  : rule.status === 'review'
                    ? 'text-amber-300 font-semibold'
                    : 'text-zinc-400';
              const label =
                rule.status === 'applicable'
                  ? 'Applicable'
                  : rule.status === 'review'
                    ? 'Review'
                    : 'Not Triggered';
              const docMatches = matchRequiredDocumentsAgainstVault(
                rule.requiredDocuments,
                allVaultDocs
              );
              return (
                <tr key={rule.id} className="hover:bg-white/[0.04] transition-colors">
                  <td className="px-5 py-4 align-top max-w-xs">
                    <div className="font-medium text-[#f5f5f2]">{rule.name}</div>
                    <div className="text-xs text-zinc-400 mt-0.5">{rule.authority}</div>
                  </td>
                  <td className="px-5 py-4 align-top whitespace-nowrap">
                    <span className={`text-xs font-mono ${tone}`}>{label}</span>
                  </td>
                  <td className="px-5 py-4 align-top max-w-md text-xs text-zinc-400 space-y-1">
                    <div className="text-[#f5f5f2]">{rule.reason}</div>
                    <div className="text-zinc-400">Basis: {rule.ruleBasis}</div>
                  </td>
                  <td className="px-5 py-4 align-top text-xs max-w-xs">
                    <ul className="space-y-1.5">
                      {docMatches.map((m) => (
                        <li key={m.requiredLabel} className="flex items-start gap-1.5">
                          {m.matched ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300 shrink-0 mt-0.5" />
                          ) : (
                            <CircleDashed className="w-3.5 h-3.5 text-zinc-500 shrink-0 mt-0.5" />
                          )}
                          <div>
                            <div className={m.matched ? 'text-[#f5f5f2]' : 'text-zinc-400'}>
                              {m.requiredLabel}
                            </div>
                            {m.matched && m.matchedDocName && (
                              <div className="text-[11px] text-emerald-300">
                                Likely indexed:{' '}
                                {onInspectCase && m.matchedCaseId ? (
                                  <button
                                    type="button"
                                    onClick={() => onInspectCase(m.matchedCaseId!)}
                                    className="underline cursor-pointer"
                                  >
                                    {m.matchedDocName}
                                  </button>
                                ) : (
                                  m.matchedDocName
                                )}
                              </div>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </td>
                  <td className="px-5 py-4 align-top text-right whitespace-nowrap">
                    <div className="flex flex-col items-end gap-1.5">
                      <a
                        href={rule.officialPortal}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-[#7da8ff] hover:underline"
                      >
                        Official
                        <ExternalLink className="w-3 h-3" />
                      </a>
                      {rule.status !== 'not_triggered' && (() => {
                        const expectedTitle = `verify ${rule.name}`.toLowerCase();
                        const alreadyScheduled =
                          scheduledIds.has(rule.id) ||
                          deadlines.some(
                            (d) =>
                              d.status !== 'dismissed' &&
                              d.title.trim().toLowerCase() === expectedTitle
                          );
                        return (
                          <button
                            type="button"
                            disabled={schedulingId === rule.id || alreadyScheduled}
                            onClick={() => void handleScheduleInChronos(rule)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-zinc-300 bg-[#151924] hover:bg-white/[0.12] disabled:opacity-50 rounded cursor-pointer"
                          >
                            {schedulingId === rule.id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <CalendarPlus className="w-3 h-3" />
                            )}
                            {alreadyScheduled ? 'Scheduled' : 'Track'}
                          </button>
                        );
                      })()}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
