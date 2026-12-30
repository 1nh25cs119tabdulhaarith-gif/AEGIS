import { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  ArrowLeft,
  Bell,
  Building2,
  Grid3X3,
  Layers,
  LogIn,
  LogOut,
  Mic,
  Orbit,
  Search,
  Sparkles,
} from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OrbitHome } from './components/OrbitHome';
import { OverviewView } from './components/OverviewView';
import { VeritasModule } from './components/VeritasModule';
import { RegulusView } from './components/RegulusView';
import { ArchiveView } from './components/ArchiveView';
import { AuditSettingsView } from './components/AuditSettingsView';
import { ScribeView } from './components/ScribeView';
import { AtlasComparisonPanel } from './components/AtlasComparisonPanel';
import { ChronosDeadlinesPanel } from './components/ChronosDeadlinesPanel';
import { SentinelView } from './components/SentinelView';
import { OracleEligibilityPanel } from './components/OracleEligibilityPanel';
import { NexusView } from './components/NexusView';
import { LexiconView } from './components/LexiconView';
import { PrismView } from './components/PrismView';
import { GenesisView } from './components/GenesisView';
import { GlobalSearchModal } from './components/GlobalSearchModal';
import { SmartNotificationsDrawer } from './components/SmartNotificationsDrawer';
import { CentralAssistantDrawer } from './components/CentralAssistantDrawer';
import { GlobalVoiceDrawer } from './components/GlobalVoiceDrawer';
import type { AegisOneProposedAction } from './lib/aegisOneTypes';
import {
  AEGIS_MODULES,
  getModuleBySlug,
  type ModuleCategory,
  type ModuleSlug,
} from './lib/modules';
import {
  auth,
  ensureUserProfile,
  formatFirestoreErrorMessage,
  isUserAdmin,
  signInWithGoogle,
  signOutUser,
} from './lib/firebase';
import {
  INITIAL_DEMO_AUDITS,
  INITIAL_DEMO_CASES,
  INITIAL_DEMO_DOCUMENTS,
  INITIAL_DEMO_POLICIES,
  INITIAL_DEMO_RESOLUTIONS,
} from './lib/demoData';
import {
  createComplianceDeadline,
  createOrgMember,
  createOrganisation,
  fetchAllUserAuditLogs,
  fetchAllUserDocuments,
  fetchBackupManifests,
  fetchCaseDetails,
  fetchComplianceDeadlines,
  fetchOrgMembers,
  fetchOrganisations,
  fetchRegulatoryUpdates,
  fetchRegulusAuditLogs,
  fetchRegulusPolicies,
  fetchResearchRecords,
  fetchSystemAuditLogs,
  fetchVeritasCases,
  logSystemAuditEvent,
  restoreFromVerifiedBackup,
  saveBackupManifest,
  saveRegulatoryUpdate,
  updateOrgMember,
  updateOrganisation,
  updateRegulatoryUpdateVerification,
} from './lib/veritasStore';
import { compileComplianceRisks, computeReadinessMetrics } from './lib/complianceEngine';
import {
  computeAllModuleStatuses,
  readLocalNexusSummary,
  readLocalScribeDraftCount,
  type NexusStoredSummary,
} from './lib/moduleStatus';
import { generateSmartNotifications } from './lib/notifications';
import { normalizeRole, ROLE_DEFINITIONS } from './lib/rbac';
import type { AegisBackupEnvelope } from './lib/backupManager';
import type { MonitoredUpdateCandidate } from './lib/aegisApi';
import type {
  AegisRole,
  AuditLog,
  BackupManifest,
  CaseDocument,
  ComplianceDeadline,
  GlobalSearchResult,
  Organisation,
  OrgMembership,
  RegulatoryChangeRecord,
  RegulusAuditLog,
  RegulusPolicy,
  ResearchRecord,
  ResolutionRecord,
  SystemAuditEvent,
  VerificationStatus,
  VeritasCase,
} from './types/aegis';

type ActiveRoute =
  | { kind: 'home' }
  | { kind: 'workspace' }
  | { kind: 'module'; slug: ModuleSlug };

function parsePathname(pathname: string): ActiveRoute {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/' || clean === '/explore') return { kind: 'home' };
  if (clean === '/workspace' || clean === '/overview' || clean === '/settings/audit') {
    return { kind: 'workspace' };
  }
  if (clean === '/module/archive') return { kind: 'module', slug: 'vault' };
  if (clean.startsWith('/module/')) {
    const slug = clean.slice('/module/'.length);
    const matched = getModuleBySlug(slug);
    if (matched) return { kind: 'module', slug: matched.id };
  }
  return { kind: 'home' };
}

function routeToPath(route: ActiveRoute): string {
  if (route.kind === 'home') return '/';
  if (route.kind === 'workspace') return '/workspace';
  return `/module/${route.slug}`;
}

function parseWorkspaceTab(pathname: string): 'overview' | 'audit' {
  const clean = pathname.replace(/\/+$/, '') || '/';
  return clean === '/settings/audit' ? 'audit' : 'overview';
}

function AegisApp() {
  const [route, setRoute] = useState<ActiveRoute>(() => parsePathname(window.location.pathname));
  const [viewMode, setViewMode] = useState<'orbit' | 'grid'>('orbit');
  const [homeCategory, setHomeCategory] = useState<'All' | ModuleCategory>('All');
  const [homeSearch, setHomeSearch] = useState('');
  const [workspaceTab, setWorkspaceTab] = useState<'overview' | 'audit'>(() =>
    parseWorkspaceTab(window.location.pathname)
  );

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState('');

  const [realCases, setRealCases] = useState<VeritasCase[]>([]);
  const [realPolicies, setRealPolicies] = useState<RegulusPolicy[]>([]);
  const [regulusAuditLogs, setRegulusAuditLogs] = useState<RegulusAuditLog[]>([]);
  const [researchRecords, setResearchRecords] = useState<ResearchRecord[]>([]);
  const [organisations, setOrganisations] = useState<Organisation[]>([]);
  const [deadlines, setDeadlines] = useState<ComplianceDeadline[]>([]);
  const [regulatoryUpdates, setRegulatoryUpdates] = useState<RegulatoryChangeRecord[]>([]);
  const [systemAuditLogs, setSystemAuditLogs] = useState<SystemAuditEvent[]>([]);
  const [orgMembers, setOrgMembers] = useState<OrgMembership[]>([]);
  const [backupManifests, setBackupManifests] = useState<BackupManifest[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [casesError, setCasesError] = useState('');
  const [secondaryWarning, setSecondaryWarning] = useState('');

  // Global cross-module intelligence controls
  const [activeOrgId, setActiveOrgId] = useState<string>('all');
  const [searchOpen, setSearchOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [dismissedNotifIds, setDismissedNotifIds] = useState<Set<string>>(() => {
    try {
      const saved = localStorage.getItem('aegis_dismissed_notifs_v1');
      if (saved) return new Set(JSON.parse(saved) as string[]);
    } catch {
      // Ignore storage errors
    }
    return new Set();
  });

  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  const [focusedPolicyId, setFocusedPolicyId] = useState<string | null>(null);
  const [focusedDeadlineId, setFocusedDeadlineId] = useState<string | null>(null);
  const [realDocsByCase, setRealDocsByCase] = useState<Record<string, CaseDocument[]>>({});
  const [realResByCase, setRealResByCase] = useState<Record<string, ResolutionRecord[]>>({});
  const [realAuditsByCase, setRealAuditsByCase] = useState<Record<string, AuditLog[]>>({});
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [scribeDraftCount, setScribeDraftCount] = useState<number>(() => readLocalScribeDraftCount());
  const [nexusSummary, setNexusSummary] = useState<NexusStoredSummary>(() => readLocalNexusSummary());

  const navigateRoute = useCallback((next: ActiveRoute) => {
    setRoute(next);
    if (next.kind !== 'module' || next.slug !== 'veritas') {
      setSelectedCaseId(null);
    }
    if (next.kind !== 'module' || next.slug !== 'regulus') {
      setFocusedPolicyId(null);
    }
    if (next.kind !== 'module' || next.slug !== 'chronos') {
      setFocusedDeadlineId(null);
    }
    const targetPath = routeToPath(next);
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const navigateByPath = useCallback(
    (path: string) => {
      if (path === '/settings/audit') {
        setWorkspaceTab('audit');
        navigateRoute({ kind: 'workspace' });
        return;
      }
      if (path === '/overview') {
        setWorkspaceTab('overview');
        navigateRoute({ kind: 'workspace' });
        return;
      }
      navigateRoute(parsePathname(path));
    },
    [navigateRoute]
  );

  useEffect(() => {
    const onPop = () => {
      const next = parsePathname(window.location.pathname);
      setRoute(next);
      if (next.kind === 'workspace') {
        setWorkspaceTab(parseWorkspaceTab(window.location.pathname));
      }
      if (next.kind !== 'module' || next.slug !== 'veritas') {
        setSelectedCaseId(null);
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        try {
          await ensureUserProfile(nextUser);
        } catch (err) {
          console.error('Profile init error:', err);
        }
      } else {
        setRealCases([]);
        setRealPolicies([]);
        setRegulusAuditLogs([]);
        setResearchRecords([]);
        setOrganisations([]);
        setDeadlines([]);
        setRegulatoryUpdates([]);
        setSystemAuditLogs([]);
        setOrgMembers([]);
        setBackupManifests([]);
        setRealDocsByCase({});
        setRealResByCase({});
        setRealAuditsByCase({});
        setCasesError('');
        setSecondaryWarning('');
        setActiveOrgId('all');
      }
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    const onShortcut = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('aegis_dismissed_notifs_v1', JSON.stringify(Array.from(dismissedNotifIds)));
    } catch {
      // Ignore storage errors
    }
  }, [dismissedNotifIds]);

  const refreshData = useCallback(async () => {
    if (!user) return;
    setLoadingData(true);
    setCasesError('');
    setSecondaryWarning('');

    const results = await Promise.allSettled([
      fetchVeritasCases(user),
      fetchRegulusPolicies(user),
      fetchAllUserDocuments(user),
      fetchAllUserAuditLogs(user),
      fetchRegulusAuditLogs(user),
      fetchResearchRecords(user),
      fetchOrganisations(user),
      fetchComplianceDeadlines(user),
      fetchRegulatoryUpdates(user),
      fetchSystemAuditLogs(user),
      fetchOrgMembers(user),
      fetchBackupManifests(user),
    ]);

    const [
      casesRes,
      policiesRes,
      allDocsRes,
      allAuditsRes,
      regulusLogsRes,
      researchRes,
      orgsRes,
      deadlinesRes,
      regUpdatesRes,
      sysAuditRes,
      orgMemRes,
      backupRes,
    ] = results;

    if (casesRes.status === 'fulfilled') {
      setRealCases(casesRes.value);
    } else {
      setCasesError(
        formatFirestoreErrorMessage(
          casesRes.reason,
          'Failed to load VERITAS cases from Firestore.'
        )
      );
    }

    const warnings: string[] = [];
    if (policiesRes.status === 'fulfilled') setRealPolicies(policiesRes.value);
    else warnings.push('REGULUS policies could not be refreshed.');
    if (allDocsRes.status === 'fulfilled') setRealDocsByCase((prev) => ({ ...prev, ...allDocsRes.value }));
    else warnings.push('Global Evidence Vault sync unavailable.');
    if (allAuditsRes.status === 'fulfilled') setRealAuditsByCase((prev) => ({ ...prev, ...allAuditsRes.value }));
    else warnings.push('Global audit log sync unavailable.');
    if (regulusLogsRes.status === 'fulfilled') setRegulusAuditLogs(regulusLogsRes.value);
    else warnings.push('REGULUS audit history could not be refreshed.');
    if (researchRes.status === 'fulfilled') setResearchRecords(researchRes.value);
    else warnings.push('Saved research snapshots could not be refreshed.');
    if (orgsRes.status === 'fulfilled') setOrganisations(orgsRes.value);
    else warnings.push('Organisation workspaces could not be refreshed.');
    if (deadlinesRes.status === 'fulfilled') setDeadlines(deadlinesRes.value);
    else warnings.push('CHRONOS deadlines could not be refreshed.');
    if (regUpdatesRes.status === 'fulfilled') setRegulatoryUpdates(regUpdatesRes.value);
    if (sysAuditRes.status === 'fulfilled') setSystemAuditLogs(sysAuditRes.value);
    if (orgMemRes.status === 'fulfilled') setOrgMembers(orgMemRes.value);
    if (backupRes.status === 'fulfilled') setBackupManifests(backupRes.value);

    if (warnings.length > 0) {
      setSecondaryWarning(warnings.join(' '));
    }
    setLoadingData(false);
  }, [user]);

  useEffect(() => {
    if (authReady && user) {
      void refreshData();
    }
  }, [authReady, user, refreshData]);

  const refreshCaseDetails = useCallback(
    async (caseId: string) => {
      if (!user || caseId.startsWith('demo-')) return;
      setLoadingDetails(true);
      try {
        const details = await fetchCaseDetails(caseId, user);
        setRealDocsByCase((prev) => ({ ...prev, [caseId]: details.documents }));
        setRealResByCase((prev) => ({ ...prev, [caseId]: details.resolutions }));
        setRealAuditsByCase((prev) => ({ ...prev, [caseId]: details.auditLogs }));
      } catch (err) {
        setSecondaryWarning(
          formatFirestoreErrorMessage(
            err,
            'Failed to load case documents and audit history.'
          )
        );
      } finally {
        setLoadingDetails(false);
      }
    },
    [user]
  );

  useEffect(() => {
    if (selectedCaseId && !selectedCaseId.startsWith('demo-') && user) {
      void refreshCaseDetails(selectedCaseId);
    }
  }, [selectedCaseId, user, refreshCaseDetails]);

  const allCases = useMemo(() => [...realCases, ...INITIAL_DEMO_CASES], [realCases]);
  const allPolicies = useMemo(() => [...realPolicies, ...INITIAL_DEMO_POLICIES], [realPolicies]);
  const allDocuments = useMemo(
    () => ({ ...INITIAL_DEMO_DOCUMENTS, ...realDocsByCase }),
    [realDocsByCase]
  );
  const allResolutions = useMemo(
    () => ({ ...INITIAL_DEMO_RESOLUTIONS, ...realResByCase }),
    [realResByCase]
  );
  const allAudits = useMemo(
    () => ({ ...INITIAL_DEMO_AUDITS, ...realAuditsByCase }),
    [realAuditsByCase]
  );

  // Preserve legacy records lacking orgId when viewing All Workspaces
  const scopedCases = useMemo(() => {
    if (activeOrgId === 'all') return allCases;
    return allCases.filter((c) => c.orgId === activeOrgId || !c.orgId);
  }, [activeOrgId, allCases]);

  const moduleStatuses = useMemo(
    () =>
      computeAllModuleStatuses({
        cases: scopedCases,
        policies: allPolicies,
        researchRecords,
        regulatoryUpdates,
        deadlines,
        documentsByCase: allDocuments,
        organisations,
        signedIn: Boolean(user),
        scribeDraftCount,
        nexusSummary,
      }),
    [
      allDocuments,
      allPolicies,
      deadlines,
      nexusSummary,
      organisations,
      regulatoryUpdates,
      researchRecords,
      scopedCases,
      scribeDraftCount,
      user,
    ]
  );

  const moduleCounts = useMemo<Record<ModuleSlug, string>>(() => {
    const map = {} as Record<ModuleSlug, string>;
    for (const s of moduleStatuses) {
      map[s.id] = s.cardMetric;
    }
    return map;
  }, [moduleStatuses]);

  async function handleSignIn() {
    setAuthError('');
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google sign-in failed.');
    }
  }

  async function handleSignOut() {
    setAuthError('');
    try {
      await signOutUser();
      setSelectedCaseId(null);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-out failed.');
    }
  }

  const admin = isUserAdmin(user);
  const currentRole: AegisRole = useMemo(() => {
    if (!user) return 'employee';
    const matchingMember = orgMembers.find(
      (m) =>
        m.status === 'active' &&
        (activeOrgId === 'all' || m.orgId === activeOrgId) &&
        m.userEmail.toLowerCase() === (user.email || '').toLowerCase()
    );
    return normalizeRole(matchingMember?.role, admin);
  }, [admin, activeOrgId, orgMembers, user]);

  const activeOrg = useMemo(
    () => organisations.find((o) => o.id === activeOrgId) || null,
    [activeOrgId, organisations]
  );
  const orgScopeLabel = activeOrg ? activeOrg.name : 'All Workspaces';

  const scopedRisks = useMemo(
    () => compileComplianceRisks(scopedCases, allPolicies, deadlines),
    [allPolicies, deadlines, scopedCases]
  );

  const smartNotifications = useMemo(
    () =>
      generateSmartNotifications({
        deadlines,
        cases: scopedCases,
        risks: scopedRisks,
        regulatoryUpdates,
        organisations,
        activeOrgId,
        alertWindowDays: activeOrg?.deadlineAlertDays ?? 7,
      }),
    [activeOrg?.deadlineAlertDays, activeOrgId, deadlines, organisations, regulatoryUpdates, scopedCases, scopedRisks]
  );

  const unreadNotifCount = useMemo(
    () => smartNotifications.filter((n) => !dismissedNotifIds.has(n.id)).length,
    [dismissedNotifIds, smartNotifications]
  );

  const centralWorkspaceContext = useMemo(() => {
    const totalDocs = Object.values(allDocuments).reduce((sum, list) => sum + list.length, 0);
    const readiness = computeReadinessMetrics({
      cases: scopedCases,
      policies: allPolicies,
      documentsByCase: allDocuments,
      deadlines,
      realOnly: Boolean(user && realCases.length > 0),
    });
    const openCases = scopedCases.slice(0, 8).map((c) => `${c.caseNumber} (${c.status}, ${c.severity}, ${c.dataOrigin}): ${c.title}`).join('; ');
    const upcomingDls = deadlines.filter((d) => d.status === 'open').slice(0, 6).map((d) => `${d.title} due ${d.dueDate} (${d.authority})`).join('; ');
    const topUpdates = regulatoryUpdates.slice(0, 5).map((u) => `${u.title} (${u.authority}, ${u.publicationDate}, ${u.humanVerificationStatus})`).join('; ');
    const orgList = organisations.map((o) => `${o.name} [${o.state || o.jurisdiction} / ${o.industry}]`).join('; ');
    return [
      `Role: ${ROLE_DEFINITIONS[currentRole].label} | Scope: ${orgScopeLabel}`,
      `Organisations (${organisations.length}): ${orgList || 'None created yet'}`,
      `PRISM Readiness: ${readiness.score === null ? 'N/A (no real records)' : `${readiness.score}/100`} (${readiness.scope})`,
      `VERITAS Cases (${realCases.length} real, ${INITIAL_DEMO_CASES.length} demo): ${openCases || 'None'}`,
      `VAULT Evidence Metadata Files: ${totalDocs}`,
      `REGULUS Policies (${allPolicies.length}) & Research Snapshots (${researchRecords.length})`,
      `Live Regulatory Updates (${regulatoryUpdates.length}): ${topUpdates || 'None saved yet'}`,
      `CHRONOS Open Deadlines (${deadlines.filter((d) => d.status === 'open').length}): ${upcomingDls || 'None'}`,
      `SENTINEL Active Risks (${scopedRisks.length}, ${scopedRisks.filter((r) => r.severity === 'high').length} high)`,
    ].join('\n');
  }, [allDocuments, allPolicies, currentRole, deadlines, orgScopeLabel, organisations, realCases.length, regulatoryUpdates, researchRecords.length, scopedCases, scopedRisks, user]);

  function handleInspectCase(caseId: string) {
    setSelectedCaseId(caseId);
    navigateRoute({ kind: 'module', slug: 'veritas' });
  }

  async function handleCaseCreated(createdCase: VeritasCase) {
    setRealCases((prev) => [createdCase, ...prev.filter((c) => c.id !== createdCase.id)]);
    setSelectedCaseId(createdCase.id);
    if (user) {
      void logSystemAuditEvent(user, {
        orgId: createdCase.orgId,
        category: 'document_upload',
        module: 'VERITAS',
        action: 'case_and_evidence_created',
        actorRole: currentRole,
        entityRef: createdCase.caseNumber,
        details: `Created case ${createdCase.caseNumber} (${createdCase.category}) with primary evidence "${createdCase.documentName}".`,
      });
    }
    await refreshData();
  }

  async function handleCreateOrganisation(input: {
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
  }) {
    if (!user) {
      void handleSignIn();
      return;
    }
    const newId = await createOrganisation(user, input);
    void logSystemAuditEvent(user, {
      orgId: newId,
      category: 'data_modification',
      module: 'GENESIS',
      action: 'organisation_created',
      actorRole: currentRole,
      entityRef: newId,
      details: `Created organisation workspace "${input.name}" (${input.state || input.jurisdiction}).`,
    });
    await refreshData();
  }

  async function handleUpdateOrganisation(
    orgId: string,
    input: {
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
    }
  ) {
    if (!user) {
      void handleSignIn();
      return;
    }
    await updateOrganisation(user, orgId, input);
    void logSystemAuditEvent(user, {
      orgId,
      category: 'data_modification',
      module: 'GENESIS',
      action: 'organisation_updated',
      actorRole: currentRole,
      entityRef: orgId,
      details: `Updated organisation profile "${input.name}".`,
    });
    await refreshData();
  }

  async function handleUpdateOrgSettings(
    orgId: string,
    settings: {
      deadlineAlertDays: number;
      retentionDays: number;
      monitoredStates: string[];
      autoNotifyHighRisk: boolean;
    }
  ) {
    if (!user) {
      void handleSignIn();
      return;
    }
    await updateOrganisation(user, orgId, settings);
    void logSystemAuditEvent(user, {
      orgId,
      category: 'data_modification',
      module: 'SETTINGS',
      action: 'tenant_settings_updated',
      actorRole: currentRole,
      entityRef: orgId,
      details: `Updated tenant alert window (${settings.deadlineAlertDays}d), retention (${settings.retentionDays}d), monitored states (${settings.monitoredStates.join(', ')}).`,
    });
    await refreshData();
  }

  async function handleSaveRegulatoryUpdate(
    candidate: MonitoredUpdateCandidate,
    affectedOrgIds: string[]
  ) {
    if (!user) {
      void handleSignIn();
      return;
    }
    const updId = await saveRegulatoryUpdate(user, {
      ...candidate,
      affectedOrgIds,
    });
    void logSystemAuditEvent(user, {
      category: 'regulatory_update',
      module: 'REGULUS',
      action: 'regulatory_update_saved',
      actorRole: currentRole,
      entityRef: updId,
      details: `Saved monitored update "${candidate.title}" (${candidate.authority}, ${candidate.publicationDate}).`,
    });
    await refreshData();
  }

  async function handleVerifyRegulatoryUpdate(updateId: string, status: VerificationStatus) {
    if (!user) {
      void handleSignIn();
      return;
    }
    await updateRegulatoryUpdateVerification(user, updateId, status);
    void logSystemAuditEvent(user, {
      category: 'regulatory_update',
      module: 'REGULUS',
      action: 'regulatory_update_verified',
      actorRole: currentRole,
      entityRef: updateId,
      details: `Marked regulatory update ${updateId} as ${status}.`,
    });
    await refreshData();
  }

  async function handleInviteMember(input: {
    orgId: string;
    orgName: string;
    userEmail: string;
    role: Exclude<AegisRole, 'super_admin'>;
  }) {
    if (!user) {
      void handleSignIn();
      return;
    }
    const memId = await createOrgMember(user, input);
    void logSystemAuditEvent(user, {
      orgId: input.orgId,
      category: 'user_access',
      module: 'RBAC',
      action: 'member_role_assigned',
      actorRole: currentRole,
      entityRef: memId,
      details: `Assigned role "${input.role}" to ${input.userEmail} in ${input.orgName}.`,
    });
    await refreshData();
  }

  async function handleUpdateMember(
    memberId: string,
    patch: { role?: Exclude<AegisRole, 'super_admin'>; status?: 'active' | 'invited' | 'revoked' }
  ) {
    if (!user) {
      void handleSignIn();
      return;
    }
    await updateOrgMember(user, memberId, patch);
    void logSystemAuditEvent(user, {
      category: 'user_access',
      module: 'RBAC',
      action: 'member_updated',
      actorRole: currentRole,
      entityRef: memberId,
      details: `Updated member ${memberId}: ${JSON.stringify(patch)}.`,
    });
    await refreshData();
  }

  async function handleRecordBackupManifest(envelope: AegisBackupEnvelope) {
    if (!user) return;
    await saveBackupManifest(user, {
      orgScope: envelope.orgScope,
      schemaVersion: envelope.schemaVersion,
      sha256: envelope.sha256,
      totalRecords: envelope.counts.total,
      summaryText: `${envelope.counts.organisations} orgs, ${envelope.counts.veritasCases} cases, ${envelope.counts.regulusPolicies} policies, ${envelope.counts.complianceDeadlines} deadlines`,
    });
    void logSystemAuditEvent(user, {
      category: 'backup_recovery',
      module: 'RECOVERY',
      action: 'backup_exported',
      actorRole: currentRole,
      entityRef: envelope.sha256.slice(0, 16),
      details: `Exported verified backup (${envelope.counts.total} real records, SHA-256 ${envelope.sha256.slice(0, 16)}…).`,
    });
    await refreshData();
  }

  async function handleExecuteBackupRestore(envelope: AegisBackupEnvelope) {
    if (!user) throw new Error('Sign in required to restore records.');
    const outcome = await restoreFromVerifiedBackup(user, envelope.payload, {
      orgIds: new Set(organisations.map((o) => o.id)),
      policyIds: new Set(realPolicies.map((p) => p.id)),
      deadlineIds: new Set(deadlines.map((d) => d.id)),
      regulatoryUpdateIds: new Set(regulatoryUpdates.map((u) => u.id)),
    });
    void logSystemAuditEvent(user, {
      category: 'backup_recovery',
      module: 'RECOVERY',
      action: 'backup_restored',
      actorRole: currentRole,
      entityRef: envelope.sha256.slice(0, 16),
      details: `Restored ${outcome.restoredOrgs} orgs, ${outcome.restoredPolicies} policies, ${outcome.restoredDeadlines} deadlines, ${outcome.restoredUpdates} updates; skipped ${outcome.skippedExisting}.`,
    });
    await refreshData();
    return outcome;
  }

  function handleGlobalSearchSelect(result: GlobalSearchResult) {
    if (result.targetModule === 'audit') {
      setWorkspaceTab('audit');
      navigateRoute({ kind: 'workspace' });
      return;
    }
    if (result.targetModule === 'overview') {
      setWorkspaceTab('overview');
      navigateRoute({ kind: 'workspace' });
      return;
    }
    if (result.targetModule === 'veritas' && result.entityId) {
      handleInspectCase(result.entityId);
      return;
    }
    if (result.targetModule === 'regulus' && result.entityId) {
      setFocusedPolicyId(result.entityId);
      navigateRoute({ kind: 'module', slug: 'regulus' });
      return;
    }
    if (result.targetModule === 'chronos' && result.entityId) {
      setFocusedDeadlineId(result.entityId);
      navigateRoute({ kind: 'module', slug: 'chronos' });
      return;
    }
    const slug = result.targetModule === 'archive' ? 'vault' : result.targetModule;
    navigateByPath(`/module/${slug}`);
  }

  function handleReportExported(format: 'pdf' | 'xlsx', includeDemo: boolean) {
    if (!user) return;
    void logSystemAuditEvent(user, {
      orgId: activeOrgId !== 'all' ? activeOrgId : undefined,
      category: 'data_modification',
      module: 'REPORTS',
      action: `report_exported_${format}`,
      actorRole: currentRole,
      entityRef: orgScopeLabel,
      details: `Exported ${format.toUpperCase()} compliance report (${includeDemo ? 'real + demo' : 'real only'}).`,
    });
  }

  const handleAuditEvent = useCallback(
    (event: {
      category: 'document_upload' | 'approval_decision' | 'data_modification' | 'regulatory_update';
      module: string;
      action: string;
      entityRef: string;
      details: string;
      orgId?: string;
    }) => {
      if (!user) return;
      void logSystemAuditEvent(user, {
        orgId: event.orgId || (activeOrgId !== 'all' ? activeOrgId : undefined),
        category: event.category,
        module: event.module,
        action: event.action,
        actorRole: currentRole,
        entityRef: event.entityRef,
        details: event.details,
      });
    },
    [activeOrgId, currentRole, user]
  );

  const activeModule = route.kind === 'module' ? getModuleBySlug(route.slug) : undefined;

  return (
    <div className="min-h-screen flex flex-col bg-[#050507] aegis-orbit-bg aegis-grid-texture text-[#f5f5f2] relative">
      {/* Sleek Dark Obsidian Top Navigation */}
      <header className="sticky top-0 z-40 h-16 bg-[#050507]/80 backdrop-blur-xl border-b border-white/10 px-4 sm:px-6 flex items-center justify-between gap-4 shadow-[0_12px_32px_-20px_rgba(0,0,0,0.95)]">
        <div className="flex items-center gap-4 min-w-0">
          <button
            type="button"
            onClick={() => navigateRoute({ kind: 'home' })}
            className="flex items-center gap-2.5 text-left whitespace-nowrap cursor-pointer group"
          >
            <span className="w-2.5 h-2.5 rounded-sm bg-[#1d4fd6] ring-2 ring-[#f5e72d]/80 shrink-0" />
            <span className="text-[15px] font-bold tracking-[0.06em] text-[#f5f5f2] group-hover:text-white">
              AEGIS
            </span>
            <span className="hidden sm:inline font-mono text-[10px] tracking-[0.16em] text-zinc-500 uppercase">
              OneVoice
            </span>
          </button>

          {activeModule && (
            <div className="hidden md:flex items-center gap-2 text-xs text-zinc-400 border-l border-white/15 pl-4 truncate">
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: activeModule.cover }}
              />
              <span className="font-mono text-zinc-300">{activeModule.name}</span>
              <span className="text-zinc-600">/</span>
              <span className="truncate">{activeModule.title}</span>
            </div>
          )}

          {route.kind === 'workspace' && (
            <div className="hidden md:flex items-center gap-2 text-xs text-zinc-300 border-l border-white/15 pl-4">
              <span>My Workspace</span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* Multi-tenant Organisation Switcher */}
          {organisations.length > 0 && (
            <div className="hidden lg:inline-flex items-center gap-1 px-2.5 h-8 rounded-full border border-white/15 bg-white/5 text-xs text-zinc-200">
              <Building2 className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              <select
                value={activeOrgId}
                onChange={(e) => setActiveOrgId(e.target.value)}
                aria-label="Active organisation workspace"
                className="bg-transparent text-xs text-zinc-200 focus:outline-none max-w-[140px] cursor-pointer"
              >
                <option value="all" className="bg-zinc-900">All Workspaces</option>
                {organisations.map((o) => (
                  <option key={o.id} value={o.id} className="bg-zinc-900">
                    {o.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Global Search (Cmd/Ctrl+K) */}
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            title="Global Search across all 12 modules (Cmd/Ctrl+K)"
            className="h-8 px-2.5 rounded-full text-xs text-zinc-300 border border-white/15 bg-white/5 hover:bg-white/10 hover:text-white inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Search className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">Search</span>
            <kbd className="hidden xl:inline text-[10px] font-mono text-zinc-400 border border-white/15 rounded px-1">⌘K</kbd>
          </button>

          {/* Smart Notifications Bell */}
          <button
            type="button"
            onClick={() => setNotifOpen(true)}
            title="Smart Notifications"
            className="relative h-8 w-8 rounded-full text-zinc-300 border border-white/15 bg-white/5 hover:bg-white/10 hover:text-white inline-flex items-center justify-center cursor-pointer"
          >
            <Bell className="w-3.5 h-3.5" />
            {unreadNotifCount > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-red-500 text-white text-[10px] font-mono font-semibold flex items-center justify-center">
                {unreadNotifCount > 9 ? '9+' : unreadNotifCount}
              </span>
            )}
          </button>

          {/* Global Voice Command Drawer */}
          <button
            type="button"
            onClick={() => setVoiceOpen(true)}
            title="AEGIS Voice Command (control all 12 modules)"
            className="h-8 px-2.5 rounded-full text-xs font-medium text-[#ff8463] border border-[#f0491f]/40 bg-[#f0491f]/10 hover:bg-[#f0491f]/20 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
          >
            <Mic className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Voice</span>
          </button>

          {/* Central AI Assistant (AEGIS ONE) */}
          <button
            type="button"
            onClick={() => setAssistantOpen(true)}
            title="AEGIS ONE — Unified AI Command Interface (connected to all 12 modules)"
            className="h-8 px-2.5 rounded-full text-xs font-medium text-emerald-300 border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">AI</span>
          </button>

          {/* Orbit / Grid switcher */}
          <div className="hidden md:inline-flex items-center p-0.5 rounded-full border border-white/15 bg-white/5">
            <button
              type="button"
              onClick={() => {
                setViewMode('orbit');
                navigateRoute({ kind: 'home' });
              }}
              className={`px-3 py-1 rounded-full text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                route.kind === 'home' && viewMode === 'orbit'
                  ? 'bg-[#f5f5f2] text-[#050507]'
                  : 'text-zinc-300 hover:text-white'
              }`}
            >
              <Orbit className="w-3 h-3" />
              Orbit
            </button>
            <button
              type="button"
              onClick={() => {
                setViewMode('grid');
                navigateRoute({ kind: 'home' });
              }}
              className={`px-3 py-1 rounded-full text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                route.kind === 'home' && viewMode === 'grid'
                  ? 'bg-[#f5f5f2] text-[#050507]'
                  : 'text-zinc-300 hover:text-white'
              }`}
            >
              <Grid3X3 className="w-3 h-3" />
              Grid
            </button>
          </div>

          <button
            type="button"
            onClick={() => navigateRoute({ kind: 'workspace' })}
            className={`h-8 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer border transition-colors ${
              route.kind === 'workspace'
                ? 'bg-[#f5f5f2] text-[#050507] border-[#f5f5f2]'
                : 'border-white/20 bg-white/5 text-zinc-200 hover:bg-white/10 hover:text-white'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">My Workspace</span>
          </button>

          {user ? (
            <button
              type="button"
              onClick={() => void handleSignOut()}
              title={`Signed in as ${user.email} (${ROLE_DEFINITIONS[currentRole].label})`}
              className="h-8 px-3 rounded-full text-xs font-medium text-zinc-300 border border-white/15 bg-white/5 hover:bg-white/10 hover:text-white inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Sign out</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleSignIn()}
              className="h-8 px-3.5 rounded-full text-xs font-semibold text-[#050507] bg-[#f5f5f2] hover:bg-white inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign in</span>
            </button>
          )}
        </div>
      </header>

      {authError && (
        <div className="max-w-[1320px] w-full mx-auto px-4 sm:px-8 pt-4">
          <div className="px-4 py-3 text-xs text-red-200 bg-red-950/60 border border-red-500/40 rounded-lg">
            {authError}
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 flex flex-col">
        {route.kind === 'home' && (
          <OrbitHome
            viewMode={viewMode}
            category={homeCategory}
            searchQuery={homeSearch}
            moduleCounts={moduleCounts}
            onViewModeChange={setViewMode}
            onCategoryChange={setHomeCategory}
            onSearchChange={setHomeSearch}
            onOpenModule={(slug) => navigateRoute({ kind: 'module', slug })}
            onOpenConversation={() => navigateRoute({ kind: 'module', slug: 'lexicon' })}
          />
        )}

        {route.kind === 'module' && activeModule && (
          <div className="max-w-[1380px] w-full mx-auto px-4 sm:px-8 py-6 sm:py-8 pb-24 space-y-6">
            {/* Compact module context header & 12-module switcher */}
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => navigateRoute({ kind: 'home' })}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-white/12 bg-white/[0.04] hover:bg-white/[0.09] text-xs font-medium text-zinc-300 hover:text-white transition-colors cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Back to Intelligence Orbit
                </button>
                <div className="flex items-center gap-2 font-mono text-[11px] text-zinc-300 px-3 py-1.5 rounded-full border border-white/10 bg-[#0b0d14]/80">
                  <span
                    className="w-2.5 h-2.5 rounded-sm shrink-0 shadow-[0_0_10px_currentColor]"
                    style={{ backgroundColor: activeModule.cover, color: activeModule.cover }}
                  />
                  <span>
                    {activeModule.number} · {activeModule.name} · {activeModule.category}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {AEGIS_MODULES.map((m) => {
                  const isActive = m.id === activeModule.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => navigateRoute({ kind: 'module', slug: m.id })}
                      style={
                        isActive
                          ? {
                              borderColor: `${m.cover}aa`,
                              boxShadow: `0 0 22px -6px ${m.cover}99`,
                            }
                          : undefined
                      }
                      className={`px-3 py-1.5 rounded-full text-[11px] font-mono font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 cursor-pointer transition-all border ${
                        isActive
                          ? 'text-white bg-white/[0.12]'
                          : 'border-white/10 bg-[#0b0d14]/65 text-zinc-400 hover:text-white hover:border-white/25 hover:bg-white/[0.06]'
                      }`}
                    >
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: m.cover }}
                      />
                      {m.name}
                    </button>
                  );
                })}
              </div>
            </div>

            {!user && authReady && (
              <div className="px-4 py-3 text-xs text-zinc-300 bg-[#101115] border border-white/10 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span>
                  Viewing clearly labeled fictional <strong>demo records</strong> alongside live tools. Sign in with Google to save real cases, deadlines, policies, and workspaces to Firestore.
                </span>
                <button
                  type="button"
                  onClick={() => void handleSignIn()}
                  className="text-xs font-semibold text-[#7da8ff] hover:text-white whitespace-nowrap shrink-0 cursor-pointer text-left sm:text-right"
                >
                  Sign in now
                </button>
              </div>
            )}

            {activeModule.id === 'veritas' && (
              <VeritasModule
                cases={scopedCases}
                loading={loadingData}
                error={casesError}
                secondaryWarning={secondaryWarning}
                selectedCaseId={selectedCaseId}
                documentsByCase={allDocuments}
                resolutionsByCase={allResolutions}
                auditsByCase={allAudits}
                loadingDetails={loadingDetails}
                user={user}
                activeOrgId={activeOrgId}
                onSelectCase={setSelectedCaseId}
                onCaseCreated={handleCaseCreated}
                onRefreshCases={refreshData}
                onRefreshCaseDetails={refreshCaseDetails}
                onAuditEvent={handleAuditEvent}
                onRequireAuth={() => void handleSignIn()}
              />
            )}

            {activeModule.id === 'regulus' && (
              <RegulusView
                policies={allPolicies}
                researchRecords={researchRecords}
                regulatoryUpdates={regulatoryUpdates}
                deadlines={deadlines}
                organisations={organisations}
                documentsByCase={allDocuments}
                cases={scopedCases}
                focusedPolicyId={focusedPolicyId}
                user={user}
                onSaveRegulatoryUpdate={handleSaveRegulatoryUpdate}
                onVerifyRegulatoryUpdate={handleVerifyRegulatoryUpdate}
                onScheduleDeadline={async (upd) => {
                  if (!user) throw new Error('Sign in with Google to schedule deadlines in Firestore.');
                  const target = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
                  const deadlineId = await createComplianceDeadline(user, {
                    title: `Review: ${upd.title.slice(0, 90)}`,
                    authority: upd.authority,
                    jurisdiction: upd.jurisdiction,
                    dueDate: target,
                    deadlineType: 'suggested',
                    notes: `Review regulatory change published ${upd.publicationDate}. Verify applicability on the official portal.`,
                    sourceUrl: upd.sourceUrl,
                  });
                  await logSystemAuditEvent(user, {
                    orgId: activeOrgId !== 'all' ? activeOrgId : undefined,
                    category: 'regulatory_update',
                    module: 'REGULUS',
                    action: 'review_deadline_scheduled',
                    actorRole: currentRole,
                    entityRef: deadlineId,
                    details: `Scheduled suggested CHRONOS review (${target}) for regulatory update "${upd.title.slice(0, 100)}".`,
                  });
                  await refreshData();
                }}
                onOpenModule={(slug) => navigateRoute({ kind: 'module', slug })}
                onInspectCase={handleInspectCase}
                onAuditEvent={handleAuditEvent}
                onRefresh={refreshData}
                onRequireAuth={() => void handleSignIn()}
              />
            )}

            {activeModule.id === 'scribe' && (
              <ScribeView
                organisations={organisations}
                onOpenModule={(slug) => navigateRoute({ kind: 'module', slug })}
                onDraftCountChange={setScribeDraftCount}
              />
            )}

            {activeModule.id === 'atlas' && (
              <div className="space-y-6">
                <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-[#0b0d14]/85 backdrop-blur-md p-6">
                  <span className="absolute inset-y-0 left-0 w-1.5" style={{ backgroundColor: '#1f4a3a' }} />
                  <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-zinc-400">04 · Expansion Intelligence</div>
                  <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#f5f5f2]">
                    ATLAS Expansion Intelligence
                  </h1>
                  <p className="mt-1 text-sm text-zinc-400 max-w-2xl">
                    Compare Indian state-to-state regulatory frameworks, reusable documentation, and cross-border lease watchpoints grounded in retrieved public sources.
                  </p>
                </div>
                <AtlasComparisonPanel
                  organisations={organisations}
                  user={user}
                  onSavedSnapshot={refreshData}
                  onOpenModule={(slug) => navigateRoute({ kind: 'module', slug })}
                  onAuditEvent={handleAuditEvent}
                  onRequireAuth={() => void handleSignIn()}
                />
              </div>
            )}

            {activeModule.id === 'chronos' && (
              <div className="space-y-6">
                <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-[#0b0d14]/85 backdrop-blur-md p-6">
                  <span className="absolute inset-y-0 left-0 w-1.5" style={{ backgroundColor: '#c9b8ee' }} />
                  <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-zinc-400">05 · Deadline Intelligence</div>
                  <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#f5f5f2]">
                    CHRONOS Deadline Intelligence
                  </h1>
                  <p className="mt-1 text-sm text-zinc-400 max-w-2xl">
                    Persistent compliance calendar distinguishing verified, target, and suggested filing dates with RFC 5545 .ics export in Asia/Kolkata time.
                  </p>
                </div>
                <ChronosDeadlinesPanel
                  deadlines={deadlines}
                  documentsByCase={allDocuments}
                  cases={scopedCases}
                  focusedDeadlineId={focusedDeadlineId}
                  user={user}
                  onRefresh={refreshData}
                  onInspectCase={handleInspectCase}
                  onOpenVault={() => navigateRoute({ kind: 'module', slug: 'vault' })}
                  onAuditEvent={handleAuditEvent}
                  onRequireAuth={() => void handleSignIn()}
                />
              </div>
            )}

            {activeModule.id === 'sentinel' && (
              <SentinelView
                cases={scopedCases}
                policies={allPolicies}
                deadlines={deadlines}
                onInspectCase={handleInspectCase}
                onOpenModule={(slug) => navigateRoute({ kind: 'module', slug: slug as ModuleSlug })}
              />
            )}

            {activeModule.id === 'oracle' && (
              <div className="space-y-6">
                <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-[#0b0d14]/85 backdrop-blur-md p-6">
                  <span className="absolute inset-y-0 left-0 w-1.5" style={{ backgroundColor: '#ecebe6' }} />
                  <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-zinc-400">07 · Eligibility Intelligence</div>
                  <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#f5f5f2]">
                    ORACLE Eligibility Intelligence
                  </h1>
                  <p className="mt-1 text-sm text-zinc-400 max-w-2xl">
                    Deterministic Indian statutory registration applicability rules — transparent thresholds with no AI guessing.
                  </p>
                </div>
                <OracleEligibilityPanel
                  organisations={organisations}
                  documentsByCase={allDocuments}
                  deadlines={deadlines}
                  user={user}
                  onRefresh={refreshData}
                  onRequireAuth={() => void handleSignIn()}
                  onOpenModule={(slug) => navigateRoute({ kind: 'module', slug })}
                  onInspectCase={handleInspectCase}
                  onAuditEvent={handleAuditEvent}
                />
              </div>
            )}

            {activeModule.id === 'nexus' && (
              <NexusView
                organisations={organisations}
                cases={scopedCases}
                policies={allPolicies}
                regulatoryUpdates={regulatoryUpdates}
                deadlines={deadlines}
                documentsByCase={allDocuments}
                scribeDraftCount={scribeDraftCount}
                user={user}
                onCreateDeadline={async (payload) => {
                  if (!user) throw new Error('Sign in with Google to schedule deadlines in Firestore.');
                  const deadlineId = await createComplianceDeadline(user, payload);
                  await logSystemAuditEvent(user, {
                    orgId: activeOrgId !== 'all' ? activeOrgId : undefined,
                    category: 'data_modification',
                    module: 'NEXUS',
                    action: 'automation_deadline_scheduled',
                    actorRole: currentRole,
                    entityRef: deadlineId,
                    details: `Scheduled ${payload.deadlineType} deadline "${payload.title}" (${payload.dueDate}) via cross-module automation console.`,
                  });
                  await refreshData();
                  return deadlineId;
                }}
                onInspectCase={handleInspectCase}
                onRequireAuth={() => void handleSignIn()}
                onAuditEvent={handleAuditEvent}
                onOpenModule={(slug) => navigateRoute({ kind: 'module', slug })}
                onSummaryChange={setNexusSummary}
              />
            )}

            {activeModule.id === 'lexicon' && (
              <LexiconView
                cases={scopedCases}
                policies={allPolicies}
                deadlines={deadlines}
                organisations={organisations}
                activeOrgLabel={orgScopeLabel}
                onOpenModule={(slug) => navigateRoute({ kind: 'module', slug })}
                onOpenOverview={() => {
                  setWorkspaceTab('overview');
                  navigateRoute({ kind: 'workspace' });
                }}
                onOpenAudit={() => {
                  setWorkspaceTab('audit');
                  navigateRoute({ kind: 'workspace' });
                }}
                onOpenSearch={() => setSearchOpen(true)}
                onOpenNotifications={() => setNotifOpen(true)}
              />
            )}

            {activeModule.id === 'prism' && (
              <PrismView
                cases={scopedCases}
                policies={allPolicies}
                documentsByCase={allDocuments}
                deadlines={deadlines}
                organisations={organisations}
                regulatoryUpdates={regulatoryUpdates}
                onInspectCase={handleInspectCase}
                onOpenModule={(slug) => navigateByPath(`/module/${slug}`)}
              />
            )}

            {activeModule.id === 'vault' && (
              <ArchiveView
                cases={scopedCases}
                documentsByCase={allDocuments}
                policies={allPolicies}
                researchRecords={researchRecords}
                regulatoryUpdates={regulatoryUpdates}
                deadlines={deadlines}
                organisations={organisations}
                auditsByCase={allAudits}
                regulusAuditLogs={regulusAuditLogs}
                systemAuditLogs={systemAuditLogs}
                orgScopeLabel={orgScopeLabel}
                generatedBy={user?.displayName || user?.email || 'Demo Preview User'}
                onReportExported={handleReportExported}
                onInspectCase={handleInspectCase}
              />
            )}

            {activeModule.id === 'genesis' && (
              <GenesisView
                user={user}
                organisations={organisations}
                onCreateOrganisation={handleCreateOrganisation}
                onUpdateOrganisation={handleUpdateOrganisation}
                onOpenModule={(slug) => navigateRoute({ kind: 'module', slug })}
                onRequireAuth={() => void handleSignIn()}
              />
            )}
          </div>
        )}

        {route.kind === 'workspace' && (
          <div className="max-w-[1380px] w-full mx-auto px-4 sm:px-8 py-6 sm:py-8 pb-24 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => navigateRoute({ kind: 'home' })}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-white/12 bg-white/[0.04] hover:bg-white/[0.09] text-xs font-medium text-zinc-300 hover:text-white transition-colors cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Orbit Home
                </button>
                <div className="inline-flex items-center gap-1 p-1 rounded-full bg-[#0b0d14]/90 border border-white/12 backdrop-blur-md">
                  <button
                    type="button"
                    onClick={() => setWorkspaceTab('overview')}
                    className={`px-4 py-1.5 rounded-full text-xs font-medium cursor-pointer transition-all ${
                      workspaceTab === 'overview'
                        ? 'bg-[#f5f5f2] text-[#050507] shadow-[0_0_20px_-6px_rgba(245,245,242,0.65)]'
                        : 'text-zinc-300 hover:text-white'
                    }`}
                  >
                    Overview &amp; Risk
                  </button>
                  <button
                    type="button"
                    onClick={() => setWorkspaceTab('audit')}
                    className={`px-4 py-1.5 rounded-full text-xs font-medium cursor-pointer transition-all ${
                      workspaceTab === 'audit'
                        ? 'bg-[#f5f5f2] text-[#050507] shadow-[0_0_20px_-6px_rgba(245,245,242,0.65)]'
                        : 'text-zinc-300 hover:text-white'
                    }`}
                  >
                    Audit, Access &amp; Workspaces
                  </button>
                </div>
              </div>
              <div className="text-xs font-mono text-zinc-400">
                {user
                  ? `${user.displayName || user.email} · ${admin ? 'Reviewer / Admin' : 'Analyst'}`
                  : 'Demo Preview · Sign in to persist records'}
              </div>
            </div>

            {workspaceTab === 'overview' ? (
              <OverviewView
                cases={scopedCases}
                policies={allPolicies}
                documentsByCase={allDocuments}
                deadlines={deadlines}
                auditsByCase={allAudits}
                regulusAuditLogs={regulusAuditLogs}
                researchRecords={researchRecords}
                regulatoryUpdates={regulatoryUpdates}
                systemAuditLogs={systemAuditLogs}
                organisations={organisations}
                orgScopeLabel={orgScopeLabel}
                generatedBy={user?.displayName || user?.email || 'Demo Preview User'}
                signedIn={Boolean(user)}
                isAdmin={admin}
                unreadNotifCount={unreadNotifCount}
                moduleStatuses={moduleStatuses}
                onReportExported={handleReportExported}
                onNavigate={navigateByPath}
                onInspectCase={handleInspectCase}
                onOpenSearch={() => setSearchOpen(true)}
                onOpenVoice={() => setVoiceOpen(true)}
                onOpenAssistant={() => setAssistantOpen(true)}
              />
            ) : (
              <AuditSettingsView
                user={user}
                currentRole={currentRole}
                activeOrgScope={orgScopeLabel}
                cases={scopedCases}
                auditsByCase={allAudits}
                regulusPolicies={allPolicies}
                regulusAuditLogs={regulusAuditLogs}
                deadlines={deadlines}
                researchRecords={researchRecords}
                regulatoryUpdates={regulatoryUpdates}
                systemAuditLogs={systemAuditLogs}
                organisations={organisations}
                orgMembers={orgMembers}
                backupManifests={backupManifests}
                onCreateOrganisation={handleCreateOrganisation}
                onUpdateOrgSettings={handleUpdateOrgSettings}
                onInviteMember={handleInviteMember}
                onUpdateMember={handleUpdateMember}
                onRecordBackupManifest={handleRecordBackupManifest}
                onExecuteBackupRestore={handleExecuteBackupRestore}
                onInspectCase={handleInspectCase}
                onRequireAuth={() => void handleSignIn()}
              />
            )}
          </div>
        )}
      </main>

      {/* Global Search Modal (Cmd/Ctrl+K) */}
      <GlobalSearchModal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        activeOrgId={activeOrgId}
        data={{
          cases: allCases,
          documentsByCase: allDocuments,
          policies: allPolicies,
          researchRecords,
          regulatoryUpdates,
          deadlines,
          risks: scopedRisks,
          organisations,
          systemAuditLogs,
          auditsByCase: allAudits,
          regulusAuditLogs,
        }}
        onSelectResult={handleGlobalSearchSelect}
      />

      {/* Smart Notifications Drawer */}
      <SmartNotificationsDrawer
        open={notifOpen}
        onClose={() => setNotifOpen(false)}
        notifications={smartNotifications}
        dismissedIds={dismissedNotifIds}
        onDismiss={(id) => setDismissedNotifIds((prev) => new Set(prev).add(id))}
        onMarkAllRead={() =>
          setDismissedNotifIds((prev) => {
            const next = new Set(prev);
            for (const n of smartNotifications) next.add(n.id);
            return next;
          })
        }
        onResetDismissed={() => setDismissedNotifIds(new Set())}
        onNavigate={(targetModule, entityId) => {
          if (targetModule === 'veritas' && entityId) {
            handleInspectCase(entityId);
            return;
          }
          if (targetModule === 'regulus' && entityId) {
            setFocusedPolicyId(entityId);
            navigateRoute({ kind: 'module', slug: 'regulus' });
            return;
          }
          if (targetModule === 'chronos' && entityId) {
            setFocusedDeadlineId(entityId);
            navigateRoute({ kind: 'module', slug: 'chronos' });
            return;
          }
          navigateByPath(`/module/${targetModule === 'archive' ? 'vault' : targetModule}`);
        }}
      />

      {/* AEGIS ONE Unified AI Command Interface (connected to all 12 modules) */}
      <CentralAssistantDrawer
        open={assistantOpen}
        onClose={() => setAssistantOpen(false)}
        activeModule={activeModule ? activeModule.id : route.kind === 'workspace' ? workspaceTab : 'overview'}
        orgScopeLabel={orgScopeLabel}
        activeOrgId={activeOrgId}
        workspaceContext={centralWorkspaceContext}
        user={user}
        currentRole={currentRole}
        isAdmin={admin}
        moduleStatuses={moduleStatuses}
        searchData={{
          cases: allCases,
          documentsByCase: allDocuments,
          policies: allPolicies,
          researchRecords,
          regulatoryUpdates,
          deadlines,
          risks: scopedRisks,
          organisations,
          systemAuditLogs,
          auditsByCase: allAudits,
          regulusAuditLogs,
        }}
        onNavigateModule={(modSlug) => {
          if (modSlug === 'audit') {
            setWorkspaceTab('audit');
            navigateRoute({ kind: 'workspace' });
            return;
          }
          if (modSlug === 'overview') {
            setWorkspaceTab('overview');
            navigateRoute({ kind: 'workspace' });
            return;
          }
          navigateByPath(`/module/${modSlug === 'archive' ? 'vault' : modSlug}`);
        }}
        onExecuteProposedAction={async (action: AegisOneProposedAction) => {
          if (action.actionType === 'open_search') {
            setSearchOpen(true);
            return 'Opened Global Intelligence Search.';
          }
          if (action.actionType === 'inspect_case' && action.payload?.caseId) {
            handleInspectCase(action.payload.caseId);
            return `Opened VERITAS case ${action.payload.caseId}.`;
          }
          if (action.actionType === 'create_deadline') {
            if (!user) throw new Error('Sign in with Google to create a tracked deadline in Firestore.');
            const dueDate =
              action.payload?.deadlineDueDate ||
              new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
            const deadlineId = await createComplianceDeadline(user, {
              title: action.payload?.deadlineTitle || action.title,
              authority: action.payload?.deadlineAuthority || 'Compliance Authority',
              jurisdiction: action.payload?.deadlineJurisdiction || 'India',
              dueDate,
              deadlineType: 'suggested',
              notes: `${action.payload?.deadlineNotes || action.description} [AEGIS ONE Trace: ${action.traceId}]`,
            });
            await refreshData();
            return `Created suggested CHRONOS deadline ${deadlineId} (due ${dueDate}).`;
          }
          if (action.actionType === 'verify_regulatory_update') {
            if (!user) throw new Error('Sign in with Google to verify a regulatory update.');
            const updateId = action.payload?.updateId;
            if (!updateId) throw new Error('No regulatory update ID attached to this action.');
            await handleVerifyRegulatoryUpdate(updateId, 'verified');
            return `Marked regulatory update ${updateId} as verified.`;
          }
          const slug = action.targetModule === 'archive' ? 'vault' : action.targetModule;
          if (slug === 'audit') {
            setWorkspaceTab('audit');
            navigateRoute({ kind: 'workspace' });
          } else if (slug === 'overview') {
            setWorkspaceTab('overview');
            navigateRoute({ kind: 'workspace' });
          } else {
            navigateByPath(`/module/${slug}`);
          }
          return `Navigated to ${action.targetModule.toUpperCase()}.`;
        }}
        onLogAiQuery={(q, suggestedMod, traceId) => {
          if (!user) return;
          void logSystemAuditEvent(user, {
            orgId: activeOrgId !== 'all' ? activeOrgId : undefined,
            category: 'ai_analysis',
            module: 'AEGIS_ONE',
            action: traceId ? 'aegis_one_orchestrated' : 'central_ai_query',
            actorRole: currentRole,
            entityRef: traceId || suggestedMod,
            details: `AEGIS ONE query: "${q.slice(0, 200)}" (suggested: ${suggestedMod}${traceId ? `, trace: ${traceId}` : ''}).`,
          });
        }}
        onLogApprovalDecision={(action, decision, note) => {
          if (!user) return;
          void logSystemAuditEvent(user, {
            orgId: activeOrgId !== 'all' ? activeOrgId : undefined,
            category: 'approval_decision',
            module: 'AEGIS_ONE',
            action: `aegis_one_action_${decision}`,
            actorRole: currentRole,
            entityRef: action.traceId,
            details: `Human decision (${decision}) on "${action.title}" [${action.actionType} → ${action.targetModule}]: ${note.slice(0, 200)}`,
          });
        }}
      />

      {/* Global Voice Command Drawer (controls all 12 modules) */}
      <GlobalVoiceDrawer
        open={voiceOpen}
        onClose={() => setVoiceOpen(false)}
        activeModule={activeModule ? activeModule.id : route.kind === 'workspace' ? workspaceTab : 'overview'}
        orgScopeLabel={orgScopeLabel}
        workspaceContext={centralWorkspaceContext}
        onExecuteTarget={(target) => {
          if (!target) return;
          if (target === 'overview') {
            setWorkspaceTab('overview');
            navigateRoute({ kind: 'workspace' });
            return;
          }
          if (target === 'audit') {
            setWorkspaceTab('audit');
            navigateRoute({ kind: 'workspace' });
            return;
          }
          if (target === 'search') {
            setSearchOpen(true);
            return;
          }
          if (target === 'notifications') {
            setNotifOpen(true);
            return;
          }
          if (target === 'assistant') {
            setAssistantOpen(true);
            return;
          }
          navigateRoute({ kind: 'module', slug: target });
        }}
      />
      {/* Floating circular AI & Voice quick-dock on operational workspace & module pages */}
      {route.kind !== 'home' && (
        <div className="fixed bottom-5 right-5 z-30 flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setVoiceOpen(true)}
            aria-label="Open AEGIS Voice Command"
            title="Voice Command (all 12 modules)"
            className="h-12 w-12 rounded-full bg-[#0b0d14]/92 backdrop-blur-xl border border-red-500/55 text-red-300 shadow-[0_0_32px_-8px_rgba(220,38,38,0.75)] hover:bg-red-500/20 hover:scale-105 transition-all inline-flex items-center justify-center cursor-pointer"
          >
            <Mic className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => setAssistantOpen(true)}
            aria-label="Open AEGIS ONE AI Command"
            title="AEGIS ONE AI Command"
            className="h-13 w-13 rounded-full bg-[#1d4fd6] text-white border border-sky-300/35 shadow-[0_0_38px_-8px_rgba(29,79,214,0.92)] hover:bg-[#255be8] hover:scale-105 transition-all inline-flex items-center justify-center cursor-pointer"
          >
            <Sparkles className="w-5 h-5" />
          </button>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AegisApp />
    </ErrorBoundary>
  );
}
