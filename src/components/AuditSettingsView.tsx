import { useState } from 'react';
import { Building2, Loader2, Plus, ShieldCheck, Sparkles } from 'lucide-react';
import type { User } from 'firebase/auth';
import {
  INDIAN_STATES,
  type AegisRole,
  type AuditLog,
  type BackupManifest,
  type ComplianceDeadline,
  type Organisation,
  type OrgMembership,
  type RegulatoryChangeRecord,
  type RegulusAuditLog,
  type RegulusPolicy,
  type ResearchRecord,
  type SystemAuditCategory,
  type SystemAuditEvent,
  type VeritasCase,
} from '../types/aegis';
import { formatTimestamp, toEpochMs, type RestoreOutcome } from '../lib/veritasStore';
import { isUserAdmin } from '../lib/firebase';
import { extractGenesisProfileViaServer } from '../lib/aegisApi';
import type { AegisBackupEnvelope } from '../lib/backupManager';
import { VoiceCaptureControl } from './VoiceCaptureControl';
import { RbacTeamPanel } from './RbacTeamPanel';
import { BackupRecoveryPanel } from './BackupRecoveryPanel';
import { ActivityAuditTimeline } from './ActivityAuditTimeline';

interface AuditSettingsViewProps {
  user: User | null;
  currentRole: AegisRole;
  activeOrgScope: string;
  cases: VeritasCase[];
  auditsByCase: Record<string, AuditLog[]>;
  regulusPolicies: RegulusPolicy[];
  regulusAuditLogs: RegulusAuditLog[];
  deadlines: ComplianceDeadline[];
  researchRecords: ResearchRecord[];
  regulatoryUpdates: RegulatoryChangeRecord[];
  systemAuditLogs: SystemAuditEvent[];
  organisations: Organisation[];
  orgMembers: OrgMembership[];
  backupManifests: BackupManifest[];
  onCreateOrganisation: (input: {
    name: string;
    jurisdiction: string;
    industry: string;
    state?: string;
    entityType?: string;
    annualTurnoverInr?: number;
    employeeCount?: number;
    exportsGoods?: boolean;
    handlesFood?: boolean;
    hasPhysicalPremises?: boolean;
  }) => Promise<void>;
  onUpdateOrgSettings: (
    orgId: string,
    settings: {
      deadlineAlertDays: number;
      retentionDays: number;
      monitoredStates: string[];
      autoNotifyHighRisk: boolean;
    }
  ) => Promise<void>;
  onInviteMember: (input: {
    orgId: string;
    orgName: string;
    userEmail: string;
    role: Exclude<AegisRole, 'super_admin'>;
  }) => Promise<void>;
  onUpdateMember: (
    memberId: string,
    patch: { role?: Exclude<AegisRole, 'super_admin'>; status?: 'active' | 'invited' | 'revoked' }
  ) => Promise<void>;
  onRecordBackupManifest: (envelope: AegisBackupEnvelope) => Promise<void>;
  onExecuteBackupRestore: (envelope: AegisBackupEnvelope) => Promise<RestoreOutcome>;
  onInspectCase: (caseId: string) => void;
  onRequireAuth: () => void;
}

export function AuditSettingsView({
  user,
  currentRole,
  activeOrgScope,
  cases,
  auditsByCase,
  regulusPolicies,
  regulusAuditLogs,
  deadlines,
  researchRecords,
  regulatoryUpdates,
  systemAuditLogs,
  organisations,
  orgMembers,
  backupManifests,
  onCreateOrganisation,
  onUpdateOrgSettings,
  onInviteMember,
  onUpdateMember,
  onRecordBackupManifest,
  onExecuteBackupRestore,
  onInspectCase,
  onRequireAuth,
}: AuditSettingsViewProps) {
  const [sysCategoryFilter, setSysCategoryFilter] = useState<'all' | SystemAuditCategory>('all');
  const [showOrgForm, setShowOrgForm] = useState(false);
  const [orgName, setOrgName] = useState('');
  const [orgState, setOrgState] = useState('Karnataka');
  const [orgJurisdiction, setOrgJurisdiction] = useState('India (Karnataka / Maharashtra)');
  const [orgIndustry, setOrgIndustry] = useState('Compliance & Operations');
  const [orgEntityType, setOrgEntityType] = useState('');
  const [orgTurnover, setOrgTurnover] = useState('');
  const [orgEmployees, setOrgEmployees] = useState('');
  const [orgExports, setOrgExports] = useState(false);
  const [orgFood, setOrgFood] = useState(false);
  const [orgPremises, setOrgPremises] = useState(true);
  const [genesisText, setGenesisText] = useState('');
  const [voiceLang, setVoiceLang] = useState('en-IN');
  const [extractingGenesis, setExtractingGenesis] = useState(false);
  const [savingOrg, setSavingOrg] = useState(false);
  const [orgError, setOrgError] = useState('');
  const [orgSuccess, setOrgSuccess] = useState('');

  const caseMap = new Map(cases.map((c) => [c.id, c]));
  const policyMap = new Map(regulusPolicies.map((p) => [p.id, p]));

  const allVeritasLogs = Object.entries(auditsByCase)
    .flatMap(([caseId, logs]) => logs.map((log) => ({ log, parent: caseMap.get(caseId) })))
    .sort((a, b) => toEpochMs(b.log.createdAt) - toEpochMs(a.log.createdAt));

  const sortedRegulusLogs = [...regulusAuditLogs].sort(
    (a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt)
  );

  const admin = isUserAdmin(user);

  async function handleGenesisExtract() {
    setOrgError('');
    setOrgSuccess('');
    if (genesisText.trim().length < 10) {
      setOrgError('Enter or dictate at least 10 characters describing the business.');
      return;
    }
    setExtractingGenesis(true);
    try {
      const extracted = await extractGenesisProfileViaServer({
        text: genesisText,
        languageCode: voiceLang,
      });
      if (extracted.name) setOrgName(extracted.name);
      if (extracted.state) setOrgState(extracted.state);
      if (extracted.jurisdiction) setOrgJurisdiction(extracted.jurisdiction);
      if (extracted.industry) setOrgIndustry(extracted.industry);
      if (extracted.entityType) setOrgEntityType(extracted.entityType);
      if (extracted.annualTurnoverInr !== null) setOrgTurnover(String(extracted.annualTurnoverInr));
      if (extracted.employeeCount !== null) setOrgEmployees(String(extracted.employeeCount));
      if (extracted.exportsGoods !== null) setOrgExports(extracted.exportsGoods);
      if (extracted.handlesFood !== null) setOrgFood(extracted.handlesFood);
      if (extracted.hasPhysicalPremises !== null) setOrgPremises(extracted.hasPhysicalPremises);
      setOrgSuccess(
        extracted.missingFields.length > 0
          ? `Extracted profile fields. Still verify manually: ${extracted.missingFields.join(', ')}.`
          : 'Extracted structured business profile fields from input.'
      );
    } catch (err) {
      setOrgError(err instanceof Error ? err.message : 'GENESIS profile extraction failed.');
    } finally {
      setExtractingGenesis(false);
    }
  }

  async function handleOrgSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    setOrgError('');
    setOrgSuccess('');
    if (orgName.trim().length < 2) {
      setOrgError('Organisation name must be at least 2 characters.');
      return;
    }
    setSavingOrg(true);
    try {
      await onCreateOrganisation({
        name: orgName.trim(),
        jurisdiction: orgJurisdiction.trim(),
        industry: orgIndustry.trim(),
        state: orgState.trim() || undefined,
        entityType: orgEntityType.trim() || undefined,
        annualTurnoverInr: orgTurnover.trim() ? Number(orgTurnover) : undefined,
        employeeCount: orgEmployees.trim() ? Math.floor(Number(orgEmployees)) : undefined,
        exportsGoods: orgExports,
        handlesFood: orgFood,
        hasPhysicalPremises: orgPremises,
      });
      setOrgName('');
      setOrgTurnover('');
      setOrgEmployees('');
      setGenesisText('');
      setShowOrgForm(false);
      setOrgSuccess('Organisation workspace saved to Firestore (available in ORACLE eligibility).');
    } catch (err) {
      setOrgError(err instanceof Error ? err.message : 'Failed to create organisation.');
    } finally {
      setSavingOrg(false);
    }
  }

  return (
    <div className="space-y-8">
      <div className="border-b border-white/10 pb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-[#f5f5f2]">
          Audit Log & Access Control
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Immutable trail of VERITAS and REGULUS actions, role-based approval authorization, and organisation workspaces.
        </p>
      </div>

      {/* Role & Authentication Card */}
      <section className="bg-[#0b0e15] border border-white/10 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-zinc-300 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="text-sm font-semibold text-[#f5f5f2]">
              {user ? user.displayName || user.email : 'Not signed in (read-only demo preview)'}
            </div>
            <div className="text-xs text-zinc-400">
              {user
                ? `${user.email} · Role: ${admin ? 'Reviewer / Admin (can approve, request more evidence, and reject resolutions)' : 'Analyst (can create cases, replace documents, and submit resolutions)'}`
                : 'Sign in with Google to save real cases, upload supporting documents, create organisation workspaces, and write audit logs to Firestore.'}
            </div>
          </div>
        </div>
        {!user && (
          <button
            type="button"
            onClick={onRequireAuth}
            className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          >
            Sign in with Google
          </button>
        )}
      </section>

      {/* Organisation Workspace Management */}
      <section className="bg-[#0b0e15] border border-white/10 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <Building2 className="w-5 h-5 text-zinc-300 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-[#f5f5f2]">Organisation Workspaces</h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Group real cases by legal entity or operating jurisdiction. Tenant role assignments are managed in the RBAC panel below, with owner/admin isolation enforced by Firestore security rules.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              if (!user) {
                onRequireAuth();
                return;
              }
              setShowOrgForm((v) => !v);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-300 bg-[#0b0e15] border border-white/10 hover:bg-white/[0.04] rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            {showOrgForm ? 'Close' : 'New Organisation'}
          </button>
        </div>

        {orgError && (
          <div className="px-3 py-2 text-xs text-red-200 bg-red-500/12 border border-red-500/35 rounded-lg">
            {orgError}
          </div>
        )}
        {orgSuccess && (
          <div className="px-3 py-2 text-xs text-emerald-200 bg-emerald-500/12 border border-emerald-500/35 rounded-lg">
            {orgSuccess}
          </div>
        )}

        {showOrgForm && user && (
          <div className="space-y-4 pt-3 border-t border-white/10">
            {/* GENESIS + LEXICON guided onboarding extractor */}
            <div className="bg-[#090b10] border border-white/10 rounded-lg p-4 space-y-3">
              <div>
                <div className="text-xs font-semibold text-[#f5f5f2]">
                  GENESIS Guided / Voice Onboarding (Optional)
                </div>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Describe the business in English or an Indian language (typed or recorded) to pre-fill profile fields. Unstated fields are never guessed.
                </p>
              </div>
              <VoiceCaptureControl
                languageCode={voiceLang}
                onLanguageChange={setVoiceLang}
                onTranscript={(t) =>
                  setGenesisText((prev) => (prev.trim() ? `${prev.trim()} ${t}` : t))
                }
                compact
              />
              <textarea
                rows={2}
                value={genesisText}
                onChange={(e) => setGenesisText(e.target.value)}
                placeholder="e.g., Horizon Foods Pvt Ltd operates in Bengaluru, Karnataka with 24 employees, ₹65 lakh annual turnover, and a leased kitchen handling packaged snacks."
                className="w-full px-3 py-2 text-xs bg-[#0b0e15] border border-white/10 rounded-lg"
              />
              <button
                type="button"
                disabled={extractingGenesis}
                onClick={() => void handleGenesisExtract()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#050507] bg-[#f5f5f2] hover:bg-white/[0.08] rounded-lg disabled:opacity-50 cursor-pointer"
              >
                {extractingGenesis ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                {extractingGenesis ? 'Extracting...' : 'Extract Profile Fields'}
              </button>
            </div>

            <form
              onSubmit={(e) => void handleOrgSubmit(e)}
              className="space-y-3"
            >
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    Organisation Name
                  </label>
                  <input
                    type="text"
                    value={orgName}
                    onChange={(e) => setOrgName(e.target.value)}
                    placeholder="e.g., Horizon Meridian Pvt Ltd"
                    required
                    className="w-full px-3 py-2 text-xs bg-[#0b0e15] border border-white/10 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    Registered State
                  </label>
                  <select
                    value={orgState}
                    onChange={(e) => setOrgState(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-[#0b0e15] border border-white/10 rounded-lg"
                  >
                    {INDIAN_STATES.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    Primary Jurisdiction
                  </label>
                  <input
                    type="text"
                    value={orgJurisdiction}
                    onChange={(e) => setOrgJurisdiction(e.target.value)}
                    placeholder="India (Karnataka)"
                    className="w-full px-3 py-2 text-xs bg-[#0b0e15] border border-white/10 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    Industry
                  </label>
                  <input
                    type="text"
                    value={orgIndustry}
                    onChange={(e) => setOrgIndustry(e.target.value)}
                    placeholder="Logistics / Manufacturing"
                    className="w-full px-3 py-2 text-xs bg-[#0b0e15] border border-white/10 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    Entity Type (optional)
                  </label>
                  <input
                    type="text"
                    value={orgEntityType}
                    onChange={(e) => setOrgEntityType(e.target.value)}
                    placeholder="private_limited"
                    className="w-full px-3 py-2 text-xs bg-[#0b0e15] border border-white/10 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    Annual Turnover INR (optional)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={orgTurnover}
                    onChange={(e) => setOrgTurnover(e.target.value)}
                    placeholder="4500000"
                    className="w-full px-3 py-2 text-xs font-mono bg-[#0b0e15] border border-white/10 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    Employees (optional)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={orgEmployees}
                    onChange={(e) => setOrgEmployees(e.target.value)}
                    placeholder="12"
                    className="w-full px-3 py-2 text-xs font-mono bg-[#0b0e15] border border-white/10 rounded-lg"
                  />
                </div>
                <button
                  type="submit"
                  disabled={savingOrg}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg cursor-pointer"
                >
                  {savingOrg && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Save Workspace
                </button>
              </div>
              <div className="flex flex-wrap gap-5 text-xs text-zinc-300">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={orgPremises} onChange={(e) => setOrgPremises(e.target.checked)} />
                  Physical premises
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={orgExports} onChange={(e) => setOrgExports(e.target.checked)} />
                  Exports goods
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={orgFood} onChange={(e) => setOrgFood(e.target.checked)} />
                  Handles food
                </label>
              </div>
            </form>
          </div>
        )}

        {organisations.length > 0 ? (
          <div className="overflow-x-auto border border-white/10 rounded-lg">
            <table className="w-full text-left border-collapse min-w-[540px]">
              <thead>
                <tr className="border-b border-white/10 bg-[#090b10] text-xs font-medium text-zinc-400">
                  <th className="px-4 py-2.5">Organisation</th>
                  <th className="px-4 py-2.5">Jurisdiction</th>
                  <th className="px-4 py-2.5">Industry</th>
                  <th className="px-4 py-2.5">Created (UTC)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.09] text-xs">
                {organisations.map((org) => (
                  <tr key={org.id}>
                    <td className="px-4 py-2.5 font-medium text-[#f5f5f2]">{org.name}</td>
                    <td className="px-4 py-2.5 text-zinc-400">{org.jurisdiction || '—'}</td>
                    <td className="px-4 py-2.5 text-zinc-400">{org.industry || '—'}</td>
                    <td className="px-4 py-2.5 font-mono text-zinc-400 tabular-nums whitespace-nowrap">
                      {formatTimestamp(org.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="text-xs text-zinc-400 pt-1">
            {user
              ? 'No organisation workspaces created yet.'
              : 'Sign in to view or create persistent organisation workspaces.'}
          </div>
        )}
      </section>

      {/* RBAC Matrix, Tenant Settings & Team Role Assignments */}
      <RbacTeamPanel
        user={user}
        currentRole={currentRole}
        isPlatformAdmin={admin}
        organisations={organisations}
        members={orgMembers}
        onInviteMember={onInviteMember}
        onUpdateMember={onUpdateMember}
        onUpdateOrgSettings={onUpdateOrgSettings}
        onRequireAuth={onRequireAuth}
      />

      {/* Backup, Recovery & Integrity Protection */}
      <BackupRecoveryPanel
        user={user}
        orgScope={activeOrgScope}
        organisations={organisations}
        cases={cases}
        policies={regulusPolicies}
        deadlines={deadlines}
        researchRecords={researchRecords}
        regulatoryUpdates={regulatoryUpdates}
        systemAuditLogs={systemAuditLogs}
        backupManifests={backupManifests}
        onRecordManifest={onRecordBackupManifest}
        onExecuteRestore={onExecuteBackupRestore}
        onRequireAuth={onRequireAuth}
      />

      {/* Unified Searchable Activity & Audit Timeline */}
      <ActivityAuditTimeline
        auditsByCase={auditsByCase}
        regulusAuditLogs={regulusAuditLogs}
        systemAuditLogs={systemAuditLogs}
        onInspectCase={onInspectCase}
      />

      {/* System-Wide Cross-Module Audit Trail */}
      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#f5f5f2]">Complete System Audit Trail</h2>
            <p className="text-xs text-zinc-400">
              Tracks uploads, modifications, AI analysis, approvals, access changes, regulatory updates, and backup/recovery events.
            </p>
          </div>
          <select
            value={sysCategoryFilter}
            onChange={(e) => setSysCategoryFilter(e.target.value as 'all' | SystemAuditCategory)}
            className="px-3 py-1.5 text-xs bg-[#0b0e15] border border-white/10 rounded-lg"
          >
            <option value="all">All Categories ({systemAuditLogs.length})</option>
            <option value="document_upload">Document Uploads</option>
            <option value="data_modification">Data Modifications</option>
            <option value="ai_analysis">AI Analysis</option>
            <option value="approval_decision">Approvals / Rejections</option>
            <option value="user_access">User Access / Roles</option>
            <option value="regulatory_update">Regulatory Updates</option>
            <option value="backup_recovery">Backup & Recovery</option>
          </select>
        </div>
        <div className="bg-[#0b0e15] border border-white/10 rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[780px]">
            <thead>
              <tr className="border-b border-white/10 text-xs font-medium text-zinc-400">
                <th className="px-4 py-3">Timestamp (UTC)</th>
                <th className="px-4 py-3">Category</th>
                <th className="px-4 py-3">Module</th>
                <th className="px-4 py-3">Actor</th>
                <th className="px-4 py-3">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.09] text-xs">
              {systemAuditLogs
                .filter((ev) => sysCategoryFilter === 'all' || ev.category === sysCategoryFilter)
                .map((ev) => (
                  <tr key={ev.id} className="hover:bg-white/[0.04]">
                    <td className="px-4 py-3 font-mono text-zinc-400 whitespace-nowrap">{formatTimestamp(ev.createdAt)}</td>
                    <td className="px-4 py-3 font-mono text-[11px] text-zinc-300 whitespace-nowrap">{ev.category.replace(/_/g, ' ')}</td>
                    <td className="px-4 py-3 font-mono text-zinc-300 whitespace-nowrap">{ev.module}</td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className="font-medium text-[#f5f5f2]">{ev.actorName}</span>{' '}
                      <span className="text-zinc-400">({ev.actorRole})</span>
                    </td>
                    <td className="px-4 py-3 text-zinc-400 max-w-md">{ev.details}</td>
                  </tr>
                ))}
              {systemAuditLogs.filter((ev) => sysCategoryFilter === 'all' || ev.category === sysCategoryFilter).length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-xs text-zinc-400">
                    {user
                      ? 'No cross-module audit events recorded for this category yet.'
                      : 'Sign in with Google to record and review append-only system audit events.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* VERITAS Global Audit Table */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-[#f5f5f2]">VERITAS Contradiction Audit Log</h2>
          <span className="text-xs font-mono text-zinc-400 tabular-nums">
            {allVeritasLogs.length} events
          </span>
        </div>
        <div className="bg-[#0b0e15] border border-white/10 rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[780px]">
            <thead>
              <tr className="border-b border-white/10 text-xs font-medium text-zinc-400">
                <th className="px-5 py-3">Timestamp (UTC)</th>
                <th className="px-5 py-3">Case</th>
                <th className="px-5 py-3">Actor</th>
                <th className="px-5 py-3">Transition</th>
                <th className="px-5 py-3">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.09] text-xs">
              {allVeritasLogs.map(({ log, parent }) => (
                <tr key={log.id} className="hover:bg-white/[0.04] transition-colors">
                  <td className="px-5 py-3.5 font-mono text-zinc-400 whitespace-nowrap tabular-nums">
                    {formatTimestamp(log.createdAt)}
                  </td>
                  <td className="px-5 py-3.5 whitespace-nowrap">
                    {parent ? (
                      <button
                        type="button"
                        onClick={() => onInspectCase(parent.id)}
                        className="font-mono text-[#7da8ff] hover:underline cursor-pointer"
                      >
                        {parent.caseNumber}
                      </button>
                    ) : (
                      <span className="font-mono text-zinc-500">{log.caseId}</span>
                    )}
                  </td>
                  <td className="px-5 py-3.5 whitespace-nowrap">
                    <span className="font-medium text-[#f5f5f2]">{log.actorName}</span>{' '}
                    <span className="text-zinc-400">({log.actorRole})</span>
                  </td>
                  <td className="px-5 py-3.5 font-mono text-zinc-300 whitespace-nowrap">
                    {log.previousStatus ? `${log.previousStatus} → ${log.newStatus}` : log.newStatus}
                  </td>
                  <td className="px-5 py-3.5 text-zinc-400 max-w-md">{log.details}</td>
                </tr>
              ))}
              {allVeritasLogs.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-sm text-zinc-400">
                    No VERITAS audit events available yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* REGULUS Audit History Table */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-[#f5f5f2]">REGULUS Policy Audit History</h2>
          <span className="text-xs font-mono text-zinc-400 tabular-nums">
            {sortedRegulusLogs.length} events
          </span>
        </div>
        <div className="bg-[#0b0e15] border border-white/10 rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[720px]">
            <thead>
              <tr className="border-b border-white/10 text-xs font-medium text-zinc-400">
                <th className="px-5 py-3">Timestamp (UTC)</th>
                <th className="px-5 py-3">Policy</th>
                <th className="px-5 py-3">Actor</th>
                <th className="px-5 py-3">Status Change</th>
                <th className="px-5 py-3">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.09] text-xs">
              {sortedRegulusLogs.map((log) => {
                const policy = policyMap.get(log.policyId);
                return (
                  <tr key={log.id} className="hover:bg-white/[0.04] transition-colors">
                    <td className="px-5 py-3.5 font-mono text-zinc-400 whitespace-nowrap tabular-nums">
                      {formatTimestamp(log.createdAt)}
                    </td>
                    <td className="px-5 py-3.5 font-mono text-zinc-300 whitespace-nowrap">
                      {policy ? policy.code : log.policyId}
                    </td>
                    <td className="px-5 py-3.5 font-medium text-[#f5f5f2] whitespace-nowrap">
                      {log.actorName}
                    </td>
                    <td className="px-5 py-3.5 font-mono text-zinc-300 whitespace-nowrap">
                      {log.previousStatus ? `${log.previousStatus} → ${log.newStatus}` : log.newStatus}
                    </td>
                    <td className="px-5 py-3.5 text-zinc-400 max-w-md">{log.details}</td>
                  </tr>
                );
              })}
              {sortedRegulusLogs.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-sm text-zinc-400">
                    {user
                      ? 'No real REGULUS policy changes recorded yet.'
                      : 'Sign in and add or update a REGULUS policy to record append-only policy audit history.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
