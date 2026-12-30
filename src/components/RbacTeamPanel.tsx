import { useState } from 'react';
import { Check, Loader2, Lock, Settings2, UserPlus, Users, X } from 'lucide-react';
import type { User } from 'firebase/auth';
import {
  INDIAN_STATES,
  type AegisRole,
  type Organisation,
  type OrgMembership,
} from '../types/aegis';
import { ROLE_DEFINITIONS, ROLE_ORDER } from '../lib/rbac';

interface RbacTeamPanelProps {
  user: User | null;
  currentRole: AegisRole;
  isPlatformAdmin: boolean;
  organisations: Organisation[];
  members: OrgMembership[];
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
  onUpdateOrgSettings: (
    orgId: string,
    settings: {
      deadlineAlertDays: number;
      retentionDays: number;
      monitoredStates: string[];
      autoNotifyHighRisk: boolean;
    }
  ) => Promise<void>;
  onRequireAuth: () => void;
}

const ASSIGNABLE_ROLES: Array<Exclude<AegisRole, 'super_admin'>> = [
  'org_admin',
  'compliance_officer',
  'reviewer',
  'auditor',
  'employee',
];

export function RbacTeamPanel({
  user,
  currentRole,
  isPlatformAdmin,
  organisations,
  members,
  onInviteMember,
  onUpdateMember,
  onUpdateOrgSettings,
  onRequireAuth,
}: RbacTeamPanelProps) {
  const [selectedOrgId, setSelectedOrgId] = useState(organisations[0]?.id || '');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<Exclude<AegisRole, 'super_admin'>>('compliance_officer');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const activeOrg = organisations.find((o) => o.id === selectedOrgId) || organisations[0] || null;
  const [alertDays, setAlertDays] = useState<number>(activeOrg?.deadlineAlertDays ?? 7);
  const [retentionDays, setRetentionDays] = useState<number>(activeOrg?.retentionDays ?? 365);
  const [autoHighRisk, setAutoHighRisk] = useState<boolean>(activeOrg?.autoNotifyHighRisk ?? true);
  const [monitoredStates, setMonitoredStates] = useState<string[]>(
    activeOrg?.monitoredStates && activeOrg.monitoredStates.length > 0
      ? activeOrg.monitoredStates
      : activeOrg?.state
        ? [activeOrg.state]
        : ['Karnataka']
  );

  function handleSelectOrg(nextId: string) {
    setSelectedOrgId(nextId);
    const org = organisations.find((o) => o.id === nextId);
    if (org) {
      setAlertDays(org.deadlineAlertDays ?? 7);
      setRetentionDays(org.retentionDays ?? 365);
      setAutoHighRisk(org.autoNotifyHighRisk ?? true);
      setMonitoredStates(
        org.monitoredStates && org.monitoredStates.length > 0
          ? org.monitoredStates
          : org.state
            ? [org.state]
            : ['Karnataka']
      );
    }
  }

  function toggleState(state: string) {
    setMonitoredStates((prev) =>
      prev.includes(state) ? prev.filter((s) => s !== state) : [...prev, state].slice(0, 12)
    );
  }

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!activeOrg) {
      setErr('Create an organisation workspace first before assigning roles.');
      return;
    }
    setErr('');
    setMsg('');
    setSaving(true);
    try {
      await onInviteMember({
        orgId: activeOrg.id,
        orgName: activeOrg.name,
        userEmail: inviteEmail.trim(),
        role: inviteRole,
      });
      setInviteEmail('');
      setMsg(`Role assignment saved for ${inviteEmail.trim()}. Note: invitation emails require an external email provider.`);
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to add member.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!user || !activeOrg) {
      onRequireAuth();
      return;
    }
    setErr('');
    setMsg('');
    setSaving(true);
    try {
      await onUpdateOrgSettings(activeOrg.id, {
        deadlineAlertDays: alertDays,
        retentionDays,
        monitoredStates,
        autoNotifyHighRisk: autoHighRisk,
      });
      setMsg(`Tenant settings updated for "${activeOrg.name}".`);
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to save tenant settings.');
    } finally {
      setSaving(false);
    }
  }

  const permCols: Array<{ key: keyof (typeof ROLE_DEFINITIONS)['super_admin']['permissions']; label: string }> = [
    { key: 'editDocuments', label: 'Edit Docs' },
    { key: 'runAiAnalysis', label: 'AI Analysis' },
    { key: 'editRegulatory', label: 'Edit Regs' },
    { key: 'approveCases', label: 'Approve' },
    { key: 'exportReports', label: 'Reports' },
    { key: 'manageRoles', label: 'Roles' },
    { key: 'restoreBackup', label: 'Restore' },
  ];

  return (
    <div className="space-y-5">
      {/* RBAC Matrix */}
      <section className="bg-[#0b0e15] border border-white/10 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-start gap-2.5">
            <Lock className="w-5 h-5 text-zinc-300 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-[#f5f5f2]">
                Role-Based Access Control (RBAC) Matrix
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Current signed-in role: <span className="font-semibold text-[#f5f5f2]">{ROLE_DEFINITIONS[currentRole].label}</span>
                {isPlatformAdmin ? ' (platform admin verified by Firestore rules)' : ' (enforced alongside Firestore owner rules)'}.
              </p>
            </div>
          </div>
          <span className="text-[11px] font-mono text-zinc-400">
            Final approvals server-gated
          </span>
        </div>

        <div className="overflow-x-auto border border-white/10 rounded-lg">
          <table className="w-full text-left border-collapse min-w-[640px]">
            <thead>
              <tr className="border-b border-white/10 bg-[#090b10] text-[11px] font-medium text-zinc-400">
                <th className="px-3.5 py-2.5">Role</th>
                {permCols.map((col) => (
                  <th key={col.key} className="px-2.5 py-2.5 text-center">{col.label}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.09] text-xs">
              {ROLE_ORDER.map((r) => {
                const def = ROLE_DEFINITIONS[r];
                const isCurrent = r === currentRole;
                return (
                  <tr key={r} className={isCurrent ? 'bg-[#1d4fd6]/10' : ''}>
                    <td className="px-3.5 py-2.5">
                      <div className="font-semibold text-[#f5f5f2]">
                        {def.label} {isCurrent && <span className="text-[10px] font-mono text-[#7da8ff]">(you)</span>}
                      </div>
                      <div className="text-[11px] text-zinc-400">{def.description}</div>
                    </td>
                    {permCols.map((col) => (
                      <td key={col.key} className="px-2.5 py-2.5 text-center">
                        {def.permissions[col.key] ? (
                          <Check className="w-4 h-4 text-emerald-600 mx-auto" />
                        ) : (
                          <X className="w-3.5 h-3.5 text-zinc-600 mx-auto" />
                        )}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Tenant Settings & Team Role Assignments */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="bg-[#0b0e15] border border-white/10 rounded-xl p-5 space-y-4">
          <div className="flex items-start gap-2.5">
            <Settings2 className="w-5 h-5 text-zinc-300 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-semibold text-[#f5f5f2]">Organisation-Specific Settings</h3>
              <p className="text-xs text-zinc-400 mt-0.5">
                Configure alert thresholds, retention policy notes, and monitored Indian states per tenant.
              </p>
            </div>
          </div>

          {organisations.length > 0 ? (
            <form onSubmit={(e) => void handleSaveSettings(e)} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">Active Organisation</label>
                <select
                  value={activeOrg?.id || ''}
                  onChange={(e) => handleSelectOrg(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#0b0e15] border border-white/10 rounded-lg"
                >
                  {organisations.map((o) => (
                    <option key={o.id} value={o.id}>{o.name}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">Deadline Alert Window (days)</label>
                  <input
                    type="number"
                    min={1}
                    max={90}
                    value={alertDays}
                    onChange={(e) => setAlertDays(Number(e.target.value) || 7)}
                    className="w-full px-3 py-2 text-xs font-mono bg-[#0b0e15] border border-white/10 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">Retention Target (days)</label>
                  <input
                    type="number"
                    min={30}
                    max={3650}
                    value={retentionDays}
                    onChange={(e) => setRetentionDays(Number(e.target.value) || 365)}
                    className="w-full px-3 py-2 text-xs font-mono bg-[#0b0e15] border border-white/10 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <div className="text-xs font-medium text-zinc-300 mb-1.5">Monitored States</div>
                <div className="flex flex-wrap gap-1.5">
                  {INDIAN_STATES.slice(0, 10).map((st) => {
                    const checked = monitoredStates.includes(st);
                    return (
                      <button
                        key={st}
                        type="button"
                        onClick={() => toggleState(st)}
                        className={`px-2 py-1 text-[11px] rounded-md border cursor-pointer ${
                          checked
                            ? 'bg-[#f5f5f2] text-[#050507] border-[#f5f5f2]'
                            : 'bg-[#090b10] text-zinc-400 border-white/10 hover:bg-white/[0.08]'
                        }`}
                      >
                        {st}
                      </button>
                    );
                  })}
                </div>
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoHighRisk}
                  onChange={(e) => setAutoHighRisk(e.target.checked)}
                />
                Flag high-priority SENTINEL risks in Smart Notifications
              </label>
              <div>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg cursor-pointer"
                >
                  {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Save Tenant Settings
                </button>
              </div>
            </form>
          ) : (
            <p className="text-xs text-zinc-400">
              Create an organisation workspace to configure tenant-specific notification and retention settings.
            </p>
          )}
        </section>

        <section className="bg-[#0b0e15] border border-white/10 rounded-xl p-5 space-y-4">
          <div className="flex items-start gap-2.5">
            <Users className="w-5 h-5 text-zinc-300 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-semibold text-[#f5f5f2]">Organisation Role Assignments</h3>
              <p className="text-xs text-zinc-400 mt-0.5">
                Assign team roles per organisation (stored in Firestore). Email delivery & multi-user token invites require an external auth/email setup.
              </p>
            </div>
          </div>

          <form onSubmit={(e) => void handleInvite(e)} className="flex flex-col sm:flex-row gap-2">
            <input
              type="email"
              required
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="teammate@company.com"
              className="flex-1 px-3 py-2 text-xs bg-[#0b0e15] border border-white/10 rounded-lg"
            />
            <select
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as Exclude<AegisRole, 'super_admin'>)}
              className="px-2.5 py-2 text-xs bg-[#0b0e15] border border-white/10 rounded-lg"
            >
              {ASSIGNABLE_ROLES.map((r) => (
                <option key={r} value={r}>{ROLE_DEFINITIONS[r].shortLabel}</option>
              ))}
            </select>
            <button
              type="submit"
              disabled={saving || !activeOrg}
              className="inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-medium text-[#050507] bg-[#f5f5f2] hover:bg-white/[0.08] disabled:opacity-50 rounded-lg cursor-pointer shrink-0"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Assign
            </button>
          </form>

          {err && <div className="px-3 py-2 text-xs text-red-200 bg-red-500/12 border border-red-500/35 rounded-lg">{err}</div>}
          {msg && <div className="px-3 py-2 text-xs text-emerald-200 bg-emerald-500/12 border border-emerald-500/35 rounded-lg">{msg}</div>}

          <div className="divide-y divide-white/[0.09] border border-white/10 rounded-lg overflow-hidden">
            {members.map((m) => (
              <div key={m.id} className="px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-medium text-[#f5f5f2] truncate">{m.userEmail}</div>
                  <div className="text-[11px] text-zinc-400">{m.orgName} · {m.status}</div>
                </div>
                <div className="flex items-center gap-1.5">
                  <select
                    value={m.role === 'super_admin' ? 'org_admin' : m.role}
                    onChange={(e) =>
                      void onUpdateMember(m.id, { role: e.target.value as Exclude<AegisRole, 'super_admin'> })
                    }
                    className="px-2 py-1 text-[11px] bg-[#0b0e15] border border-white/10 rounded"
                  >
                    {ASSIGNABLE_ROLES.map((r) => (
                      <option key={r} value={r}>{ROLE_DEFINITIONS[r].shortLabel}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() =>
                      void onUpdateMember(m.id, { status: m.status === 'revoked' ? 'invited' : 'revoked' })
                    }
                    className="px-2 py-1 text-[11px] border border-white/10 rounded hover:bg-white/[0.04] text-zinc-400 cursor-pointer"
                  >
                    {m.status === 'revoked' ? 'Restore' : 'Revoke'}
                  </button>
                </div>
              </div>
            ))}
            {members.length === 0 && (
              <div className="px-3 py-6 text-center text-xs text-zinc-400">
                No team role assignments recorded yet.
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
