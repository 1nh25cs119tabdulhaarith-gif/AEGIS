import { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  ArrowRight,
  CalendarPlus,
  CheckCircle2,
  GitBranch,
  Loader2,
  Lock,
  Play,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type {
  CaseDocument,
  ComplianceDeadline,
  Organisation,
  RegulatoryChangeRecord,
  RegulusPolicy,
  VeritasCase,
} from '../types/aegis';
import type { ModuleSlug } from '../lib/modules';
import { classifyDeadlineUrgency } from '../lib/complianceEngine';
import {
  evaluateCrossModuleAutomations,
  type AutomationActionSuggestion,
} from '../lib/automationEngine';
import type { NexusStoredSummary } from '../lib/moduleStatus';

interface WorkflowStage {
  id: string;
  title: string;
  moduleSlug: ModuleSlug;
  requiresApprovalGate: boolean;
  status: 'pending' | 'ready' | 'approved';
  notes: string;
  completedAt?: string;
}

interface WorkflowEvent {
  timestamp: string;
  action: string;
  stageTitle: string;
}

interface NexusWorkflow {
  id: string;
  name: string;
  createdAt: string;
  stages: WorkflowStage[];
  history?: WorkflowEvent[];
}

interface DemoWalkthroughStep {
  id: string;
  stepNumber: string;
  title: string;
  moduleSlug: ModuleSlug;
  moduleLabel: string;
  summary: string;
  verificationHint: string;
}

const STORAGE_KEY = 'aegis_nexus_workflows_v1';
const DEMO_PROGRESS_KEY = 'aegis_demo_walkthrough_v1';

const DEMO_WALKTHROUGH_STEPS: DemoWalkthroughStep[] = [
  {
    id: 'demo-01-veritas',
    stepNumber: '01',
    title: 'Inspect or upload conflicting compliance evidence',
    moduleSlug: 'veritas',
    moduleLabel: 'VERITAS',
    summary: 'Review location mismatch (VRT-2026-001) and expired licence (VRT-2026-002), or upload a document to trigger deterministic date/contradiction checks.',
    verificationHint: 'Check side-by-side citations, data origin badge (Real vs Demo), and human approval controls.',
  },
  {
    id: 'demo-02-oracle-atlas',
    stepNumber: '02',
    title: 'Verify statutory thresholds and state comparison',
    moduleSlug: 'oracle',
    moduleLabel: 'ORACLE',
    summary: 'Run deterministic Indian registration triggers (GST, Shops & Establishments, EPFO, FSSAI) and compare Karnataka vs Maharashtra obligations in ATLAS.',
    verificationHint: 'Zero AI guessing on thresholds — every rule cites its statutory portal and checks VAULT coverage.',
  },
  {
    id: 'demo-03-regulus',
    stepNumber: '03',
    title: 'Review policy controls & live regulatory monitor',
    moduleSlug: 'regulus',
    moduleLabel: 'REGULUS',
    summary: 'Inspect REG-IN-101 and REG-IN-204 alignment, source citations, and the live regulatory change monitor status.',
    verificationHint: 'Note: Google Search-grounded live monitoring enforces quota-safe error reporting with no fabricated updates.',
  },
  {
    id: 'demo-04-scribe',
    stepNumber: '04',
    title: 'Draft a traceable cover letter or compliance memo',
    moduleSlug: 'scribe',
    moduleLabel: 'SCRIBE',
    summary: 'Generate structured filing drafts with explicit [REQUIRED: ...] placeholders so reviewers verify missing particulars before submission.',
    verificationHint: 'Draft history is saved locally in your browser (cross-device sync not enabled).',
  },
  {
    id: 'demo-05-vault',
    stepNumber: '05',
    title: 'Verify SHA-256 hashes and document version chains',
    moduleSlug: 'vault',
    moduleLabel: 'VAULT',
    summary: 'Filter by latest version vs full chain to inspect superseded uploads (v1 → v2) and exported evidence manifests.',
    verificationHint: 'Stores metadata, excerpts, version chains, and SHA-256 digests in Firestore (binary file bytes not stored).',
  },
  {
    id: 'demo-06-chronos',
    stepNumber: '06',
    title: 'Schedule filing deadlines & enforce human sign-off',
    moduleSlug: 'chronos',
    moduleLabel: 'CHRONOS',
    summary: 'Inspect overdue/upcoming filings, verify renewal evidence requirements, and export RFC 5545 .ics calendar files in Asia/Kolkata time.',
    verificationHint: 'Deadlines require verified supporting proof before closing; overdue alerts stay visible until resolved.',
  },
  {
    id: 'demo-07-prism',
    stepNumber: '07',
    title: 'Model remediation impact & export executive reports',
    moduleSlug: 'prism',
    moduleLabel: 'PRISM',
    summary: 'Use the read-only What-If Remediation Simulator to quantify exact readiness gains, then export PDF/Excel audit packages from Overview.',
    verificationHint: 'Readiness formula weights VERITAS (45), REGULUS (30), and Evidence (25) with live overdue/expiry deductions.',
  },
];

function buildDefaultWorkflow(): NexusWorkflow {
  return {
    id: 'wf-default-india-launch',
    name: 'India Business Launch & Evidence Audit Workflow',
    createdAt: new Date().toISOString(),
    history: [
      {
        timestamp: new Date().toISOString(),
        action: 'created',
        stageTitle: 'Workflow initialized',
      },
    ],
    stages: [
      {
        id: 'st-genesis',
        title: 'Capture structured entity profile',
        moduleSlug: 'genesis',
        requiresApprovalGate: false,
        status: 'ready',
        notes: 'Use voice or free-text extraction to save an Organisation Workspace.',
      },
      {
        id: 'st-oracle',
        title: 'Evaluate statutory registration triggers',
        moduleSlug: 'oracle',
        requiresApprovalGate: false,
        status: 'pending',
        notes: 'Run deterministic threshold checks for GST, Shops & Establishments, EPFO, FSSAI.',
      },
      {
        id: 'st-regulus',
        title: 'Verify state rules with official citations',
        moduleSlug: 'regulus',
        requiresApprovalGate: false,
        status: 'pending',
        notes: 'Run grounded regulatory research and save a snapshot.',
      },
      {
        id: 'st-veritas',
        title: 'Reconcile lease/expiry contradictions (Approval Gate)',
        moduleSlug: 'veritas',
        requiresApprovalGate: true,
        status: 'pending',
        notes: 'Requires evidence upload and human reviewer approval before proceeding.',
      },
      {
        id: 'st-scribe',
        title: 'Prepare grounded filing cover letter draft',
        moduleSlug: 'scribe',
        requiresApprovalGate: false,
        status: 'pending',
        notes: 'Review all [REQUIRED: ...] placeholders before submission.',
      },
      {
        id: 'st-chronos',
        title: 'Schedule filing deadlines & export .ics (Approval Gate)',
        moduleSlug: 'chronos',
        requiresApprovalGate: true,
        status: 'pending',
        notes: 'Final compliance lead sign-off on calendar dates and Vault export.',
      },
    ],
  };
}

interface NexusViewProps {
  organisations: Organisation[];
  cases: VeritasCase[];
  policies: RegulusPolicy[];
  regulatoryUpdates?: RegulatoryChangeRecord[];
  deadlines: ComplianceDeadline[];
  documentsByCase?: Record<string, CaseDocument[]>;
  scribeDraftCount?: number;
  user?: User | null;
  onCreateDeadline?: (payload: {
    title: string;
    authority: string;
    jurisdiction: string;
    dueDate: string;
    deadlineType: 'suggested' | 'target';
    notes: string;
    sourceUrl?: string;
  }) => Promise<string>;
  onInspectCase?: (caseId: string) => void;
  onRequireAuth?: () => void;
  onAuditEvent?: (event: {
    category: 'document_upload' | 'approval_decision' | 'data_modification' | 'regulatory_update';
    module: string;
    action: string;
    entityRef: string;
    details: string;
    orgId?: string;
  }) => void;
  onOpenModule: (slug: ModuleSlug) => void;
  onSummaryChange?: (summary: NexusStoredSummary) => void;
}

export function NexusView({
  organisations,
  cases,
  policies,
  regulatoryUpdates = [],
  deadlines,
  documentsByCase = {},
  scribeDraftCount = 0,
  user = null,
  onCreateDeadline,
  onInspectCase,
  onRequireAuth,
  onAuditEvent,
  onOpenModule,
  onSummaryChange,
}: NexusViewProps) {
  const [workflows, setWorkflows] = useState<NexusWorkflow[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as NexusWorkflow[];
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return [buildDefaultWorkflow()];
  });
  const [activeId, setActiveId] = useState<string>(() => workflows[0]?.id || 'wf-default-india-launch');
  const [newName, setNewName] = useState('');
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [runningChecks, setRunningChecks] = useState(false);
  const [suiteSummary, setSuiteSummary] = useState<{
    ranAtUtc: string;
    pipelinesChecked: number;
    actionRequired: number;
    proposedDeadlines: number;
    openRisks: number;
    pendingApprovals: number;
    overdueDeadlines: number;
    error?: string;
  } | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{
    actionId: string;
    kind: 'success' | 'error';
    message: string;
  } | null>(null);
  const [reviewedDemoSteps, setReviewedDemoSteps] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem(DEMO_PROGRESS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Record<string, boolean>;
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return {};
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(workflows));
    } catch {
      // ignore storage errors
    }
    let totalStages = 0;
    let completedStages = 0;
    let readyStages = 0;
    let blockedStages = 0;
    for (const wf of workflows) {
      totalStages += wf.stages.length;
      for (const s of wf.stages) {
        if (s.status === 'approved') completedStages += 1;
        else if (s.status === 'ready') readyStages += 1;
        else blockedStages += 1;
      }
    }
    onSummaryChange?.({
      workflowCount: workflows.length,
      totalStages,
      completedStages,
      readyStages,
      blockedStages,
    });
  }, [workflows, onSummaryChange]);

  useEffect(() => {
    try {
      localStorage.setItem(DEMO_PROGRESS_KEY, JSON.stringify(reviewedDemoSteps));
    } catch {
      // ignore storage errors
    }
  }, [reviewedDemoSteps]);

  const pipelines = useMemo(
    () =>
      evaluateCrossModuleAutomations({
        organisations,
        cases,
        policies,
        regulatoryUpdates,
        deadlines,
        documentsByCase,
        scribeDraftCount,
      }),
    [organisations, cases, policies, regulatoryUpdates, deadlines, documentsByCase, scribeDraftCount]
  );

  const actionRequiredCount = pipelines.filter((p) => p.status === 'action_required').length;
  const demoCompletedCount = DEMO_WALKTHROUGH_STEPS.filter((s) => Boolean(reviewedDemoSteps[s.id])).length;

  async function handleAutomationAction(action: AutomationActionSuggestion) {
    if (action.kind === 'open_module') {
      onOpenModule(action.targetModule);
      return;
    }
    if (action.kind === 'inspect_case' && action.caseId) {
      if (onInspectCase) onInspectCase(action.caseId);
      else onOpenModule('veritas');
      return;
    }
    if (action.kind === 'create_deadline' && action.deadlinePayload) {
      if (!user) {
        onRequireAuth?.();
        setActionFeedback({
          actionId: action.id,
          kind: 'error',
          message: 'Sign in with Google to save scheduled deadlines to Firestore.',
        });
        return;
      }
      if (!onCreateDeadline) {
        setActionFeedback({
          actionId: action.id,
          kind: 'error',
          message: 'Deadline creation handler is unavailable in this view.',
        });
        return;
      }
      setBusyActionId(action.id);
      setActionFeedback(null);
      try {
        const deadlineId = await onCreateDeadline(action.deadlinePayload);
        onAuditEvent?.({
          category: 'data_modification',
          module: 'NEXUS',
          action: 'pipeline_deadline_created',
          entityRef: deadlineId,
          details: `Created ${action.deadlinePayload.deadlineType} CHRONOS deadline "${action.deadlinePayload.title}" due ${action.deadlinePayload.dueDate}.`,
        });
        setActionFeedback({
          actionId: action.id,
          kind: 'success',
          message: `Scheduled "${action.deadlinePayload.title}" due ${action.deadlinePayload.dueDate} in CHRONOS.`,
        });
      } catch (err) {
        setActionFeedback({
          actionId: action.id,
          kind: 'error',
          message: err instanceof Error ? err.message : 'Could not schedule deadline.',
        });
      } finally {
        setBusyActionId(null);
      }
    }
  }

  function handleRunAllSafeChecks() {
    setRunningChecks(true);
    try {
      const evaluated = evaluateCrossModuleAutomations({
        organisations,
        cases,
        policies,
        regulatoryUpdates,
        deadlines,
        documentsByCase,
        scribeDraftCount,
      });
      const flagged = evaluated.filter((p) => p.status === 'action_required').length;
      const proposed = evaluated.reduce(
        (sum, p) => sum + p.actions.filter((a) => a.kind === 'create_deadline').length,
        0
      );
      const pendingApprovalsCount =
        cases.filter((c) => c.status === 'Under Review').length +
        regulatoryUpdates.filter((u) => u.humanVerificationStatus === 'pending_human_review').length;
      const openCasesCount = cases.filter((c) => c.status !== 'Resolved').length;
      const overdueCount = classifyDeadlineUrgency(deadlines).overdue.length;
      const ranAtUtc = new Date().toISOString().slice(0, 19).replace('T', ' ') + ' UTC';

      setSuiteSummary({
        ranAtUtc,
        pipelinesChecked: evaluated.length,
        actionRequired: flagged,
        proposedDeadlines: proposed,
        openRisks: openCasesCount + policies.filter((p) => p.status === 'Attention Needed').length,
        pendingApprovals: pendingApprovalsCount,
        overdueDeadlines: overdueCount,
      });

      onAuditEvent?.({
        category: 'data_modification',
        module: 'NEXUS',
        action: 'automation_suite_evaluated',
        entityRef: 'all-5-pipelines',
        details: `Evaluated ${evaluated.length} automation pipelines: ${flagged} action required, ${proposed} proposed deadlines, ${pendingApprovalsCount} pending approvals, ${overdueCount} overdue.`,
      });
    } catch (err) {
      setSuiteSummary({
        ranAtUtc: new Date().toISOString().slice(0, 19).replace('T', ' ') + ' UTC',
        pipelinesChecked: 0,
        actionRequired: 0,
        proposedDeadlines: 0,
        openRisks: 0,
        pendingApprovals: 0,
        overdueDeadlines: 0,
        error: err instanceof Error ? err.message : 'Automation evaluation failed.',
      });
    } finally {
      setRunningChecks(false);
    }
  }

  function toggleDemoStep(stepId: string) {
    setReviewedDemoSteps((prev) => ({
      ...prev,
      [stepId]: !prev[stepId],
    }));
  }

  function resetDemoWalkthrough() {
    setReviewedDemoSteps({});
  }

  const active = workflows.find((w) => w.id === activeId) || workflows[0];
  const realCases = cases.filter((c) => c.dataOrigin === 'real');
  const approvedRealCases = realCases.filter((c) => c.isApproved).length;
  const openRealCases = realCases.filter((c) => c.status !== 'Resolved').length;
  const pendingApprovalCases = cases.filter((c) => c.status === 'Under Review').length;
  const attentionPolicies = policies.filter((p) => p.status === 'Attention Needed').length;
  const overdueDeadlinesCount = classifyDeadlineUrgency(deadlines).overdue.length;
  const totalDocs = Object.values(documentsByCase).reduce((sum, list) => sum + list.length, 0);

  function liveSignal(slug: ModuleSlug): string {
    if (slug === 'genesis') return `${organisations.length} saved workspace${organisations.length === 1 ? '' : 's'}`;
    if (slug === 'veritas') return `${approvedRealCases}/${realCases.length} real approved · ${pendingApprovalCases} awaiting review`;
    if (slug === 'regulus') return `${policies.length} policies · ${attentionPolicies} attention needed`;
    if (slug === 'chronos') return `${deadlines.length} deadlines · ${overdueDeadlinesCount} overdue`;
    if (slug === 'oracle') return '9 deterministic rules';
    if (slug === 'vault') return `${totalDocs} indexed files`;
    if (slug === 'scribe') return 'Grounded drafting';
    if (slug === 'atlas') return 'State comparison';
    if (slug === 'sentinel') return 'Risk register';
    if (slug === 'prism') return 'Readiness formula';
    if (slug === 'lexicon') return 'Voice & chat';
    return 'Interactive checklist stage';
  }

  function advanceStage(wfId: string, stageId: string) {
    setWorkflows((prev) =>
      prev.map((wf) => {
        if (wf.id !== wfId) return wf;
        const idx = wf.stages.findIndex((s) => s.id === stageId);
        if (idx < 0) return wf;
        const stage = wf.stages[idx];
        const nowIso = new Date().toISOString();
        const nextStages = wf.stages.map((s, i) => {
          if (i === idx) {
            return { ...s, status: 'approved' as const, completedAt: nowIso };
          }
          if (i === idx + 1 && s.status === 'pending') {
            return { ...s, status: 'ready' as const };
          }
          return s;
        });
        const actionName =
          stage.moduleSlug === 'veritas' && openRealCases > 0
            ? 'gate_approved_with_open_veritas'
            : stage.moduleSlug === 'chronos' && overdueDeadlinesCount > 0
              ? 'gate_approved_with_overdue_deadlines'
              : stage.requiresApprovalGate
                ? 'gate_approved'
                : 'stage_completed';
        return {
          ...wf,
          stages: nextStages,
          history: [
            { timestamp: nowIso, action: actionName, stageTitle: stage.title },
            ...(wf.history || []),
          ].slice(0, 25),
        };
      })
    );
  }

  function resetWorkflow(wfId: string) {
    const nowIso = new Date().toISOString();
    setWorkflows((prev) =>
      prev.map((wf) => {
        if (wf.id !== wfId) return wf;
        return {
          ...wf,
          stages: wf.stages.map((s, i) => ({
            ...s,
            status: i === 0 ? 'ready' : 'pending',
            completedAt: undefined,
          })),
          history: [
            { timestamp: nowIso, action: 'reset', stageTitle: 'Workflow reset to stage 01' },
            ...(wf.history || []),
          ].slice(0, 25),
        };
      })
    );
  }

  function deleteWorkflow(wfId: string) {
    setWorkflows((prev) => {
      if (prev.length <= 1) return prev;
      const next = prev.filter((w) => w.id !== wfId);
      if (activeId === wfId && next[0]) setActiveId(next[0].id);
      return next;
    });
  }

  function createWorkflow(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = newName.trim();
    if (trimmed.length < 3) return;
    const base = buildDefaultWorkflow();
    const created: NexusWorkflow = {
      ...base,
      id: `wf-${Date.now()}`,
      name: trimmed,
      createdAt: new Date().toISOString(),
    };
    setWorkflows((prev) => [created, ...prev]);
    setActiveId(created.id);
    setNewName('');
  }

  const completedCount = active.stages.filter((s) => s.status === 'approved').length;

  return (
    <div className="space-y-6">
      <div className="border-b border-white/10 pb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-[#f5f5f2]">
          NEXUS Workflow Intelligence
        </h1>
        <p className="mt-1 text-sm text-zinc-400 max-w-2xl">
          Live cross-module automation pipelines, guided end-to-end walkthrough, and sequential compliance DAG with explicit human approval gates. Checklist and walkthrough state persist in your browser (localStorage); scheduled deadlines persist in Firestore.
        </p>
      </div>

      {/* Live 5-Pipeline Cross-Module Automation Console */}
      <section className="bg-[#0b0e15] border border-white/10 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/10 pb-4">
          <div className="flex items-start gap-2.5">
            <GitBranch className="w-4 h-4 text-[#7da8ff] mt-1 shrink-0" />
            <div>
              <h2 className="text-base font-semibold text-[#f5f5f2]">
                Cross-Module Automation Pipelines
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Deterministic handoffs computed from live workspace records — every deadline or resolution requires explicit user action and human sign-off.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 self-start">
            <span className="text-xs font-mono px-2.5 py-1 rounded-md border border-white/10 bg-[#090b10] text-zinc-300 whitespace-nowrap tabular-nums">
              {actionRequiredCount} action required · {pipelines.length} active pipelines
            </span>
            <button
              type="button"
              disabled={runningChecks}
              onClick={handleRunAllSafeChecks}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#050507] bg-[#f5f5f2] hover:bg-white/[0.08] disabled:opacity-50 rounded-md cursor-pointer whitespace-nowrap"
            >
              {runningChecks ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              Run All Safe Checks
            </button>
          </div>
        </div>

        {suiteSummary && (
          <div
            className={`rounded-lg border px-3.5 py-2.5 text-xs flex flex-col md:flex-row md:items-center justify-between gap-2 ${
              suiteSummary.error
                ? 'bg-red-500/12 border-red-500/35 text-red-200'
                : 'bg-[#090b10] border-white/10 text-zinc-300'
            }`}
          >
            {suiteSummary.error ? (
              <span>{suiteSummary.error}</span>
            ) : (
              <>
                <div className="space-y-0.5">
                  <div className="font-semibold text-[#f5f5f2]">
                    Automation Sweep Complete · <span className="font-mono font-normal text-zinc-400">{suiteSummary.ranAtUtc}</span>
                  </div>
                  <div className="font-mono text-[11px] tabular-nums">
                    {suiteSummary.pipelinesChecked} pipelines checked · {suiteSummary.actionRequired} action required · {suiteSummary.proposedDeadlines} deadline proposals · {suiteSummary.pendingApprovals} pending approvals · {suiteSummary.overdueDeadlines} overdue
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {suiteSummary.openRisks > 0 && (
                    <button
                      type="button"
                      onClick={() => onOpenModule('sentinel')}
                      className="text-[11px] font-medium text-[#7da8ff] hover:underline cursor-pointer"
                    >
                      SENTINEL →
                    </button>
                  )}
                  {suiteSummary.overdueDeadlines > 0 && (
                    <button
                      type="button"
                      onClick={() => onOpenModule('chronos')}
                      className="text-[11px] font-medium text-[#7da8ff] hover:underline cursor-pointer"
                    >
                      CHRONOS →
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {pipelines.map((pipeline) => {
            const statusStyle =
              pipeline.status === 'action_required'
                ? 'bg-amber-500/12 text-amber-200 border-amber-500/35'
                : pipeline.status === 'monitoring'
                  ? 'bg-[#1d4fd6]/15 text-[#a9c6ff] border-[#60a5fa]/35'
                  : 'bg-emerald-500/12 text-emerald-200 border-emerald-500/35';
            const statusLabel =
              pipeline.status === 'action_required'
                ? 'Action Required'
                : pipeline.status === 'monitoring'
                  ? 'Monitoring'
                  : 'Clear';
            return (
              <div
                key={pipeline.id}
                className="border border-white/10 rounded-lg p-4 flex flex-col justify-between gap-3 bg-white/[0.03]"
              >
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-mono font-semibold text-zinc-400">
                      {pipeline.sequence}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {pipeline.humanGateRequired && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#151924] text-zinc-300 border border-white/10">
                          <ShieldCheck className="w-3 h-3" />
                          Human Gate
                        </span>
                      )}
                      <span className={`text-[10px] font-mono font-semibold px-2 py-0.5 rounded border ${statusStyle}`}>
                        {statusLabel}
                      </span>
                    </div>
                  </div>
                  <div className="text-sm font-semibold text-[#f5f5f2]">{pipeline.title}</div>
                  <p className="text-xs text-zinc-400 leading-relaxed">{pipeline.summary}</p>
                  {pipeline.evidenceLines.length > 0 && (
                    <ul className="space-y-1 text-[11px] font-mono text-zinc-400 border-t border-white/10 pt-2">
                      {pipeline.evidenceLines.map((line, i) => (
                        <li key={`${pipeline.id}-ev-${i}`} className="truncate" title={line}>
                          · {line}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {pipeline.actions.map((act) => {
                    const isBusy = busyActionId === act.id;
                    const isDeadline = act.kind === 'create_deadline';
                    return (
                      <button
                        key={act.id}
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleAutomationAction(act)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md cursor-pointer disabled:opacity-60 ${
                          isDeadline
                            ? 'bg-blue-700 hover:bg-blue-800 text-white'
                            : 'bg-[#0b0e15] border border-white/10 hover:bg-white/[0.04] text-zinc-300'
                        }`}
                      >
                        {isDeadline ? (
                          <CalendarPlus className="w-3.5 h-3.5" />
                        ) : (
                          <ArrowRight className="w-3 h-3" />
                        )}
                        {isBusy ? 'Scheduling…' : act.label}
                      </button>
                    );
                  })}
                </div>

                {actionFeedback &&
                  pipeline.actions.some((a) => a.id === actionFeedback.actionId) && (
                    <div
                      className={`text-xs px-2.5 py-1.5 rounded border ${
                        actionFeedback.kind === 'success'
                          ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-200'
                          : 'bg-red-500/12 border-red-500/35 text-red-200'
                      }`}
                    >
                      {actionFeedback.message}
                    </div>
                  )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Interactive 7-Step Live Demonstration Walkthrough */}
      <section className="bg-[#0b0e15] border border-white/10 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/10 pb-4">
          <div className="flex items-start gap-2.5">
            <Play className="w-4 h-4 text-[#7da8ff] mt-1 shrink-0" />
            <div>
              <h2 className="text-base font-semibold text-[#f5f5f2]">
                Guided Live Demonstration Workflow (7 Steps)
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Walk through real tools alongside clearly labeled demo/real records from evidence verification to executive export. Marking a step reviewed tracks walkthrough progress only — it never approves compliance cases.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 self-start">
            <span className="text-xs font-mono text-zinc-400 tabular-nums">
              {demoCompletedCount}/{DEMO_WALKTHROUGH_STEPS.length} reviewed
            </span>
            {demoCompletedCount > 0 && (
              <button
                type="button"
                onClick={resetDemoWalkthrough}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-zinc-400 border border-white/10 hover:bg-white/[0.04] rounded-md cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                Reset
              </button>
            )}
          </div>
        </div>

        <div className="w-full h-1.5 bg-[#151924] rounded-full overflow-hidden">
          <div
            className="h-full bg-blue-700 transition-all"
            style={{ width: `${Math.round((demoCompletedCount / DEMO_WALKTHROUGH_STEPS.length) * 100)}%` }}
          />
        </div>

        <div className="divide-y divide-white/[0.09]">
          {DEMO_WALKTHROUGH_STEPS.map((step) => {
            const reviewed = Boolean(reviewedDemoSteps[step.id]);
            return (
              <div
                key={step.id}
                className="py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => toggleDemoStep(step.id)}
                    aria-label={`Mark step ${step.stepNumber} ${reviewed ? 'unreviewed' : 'reviewed'}`}
                    className={`mt-0.5 w-5 h-5 rounded-full border flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                      reviewed
                        ? 'bg-emerald-700 border-emerald-700 text-white'
                        : 'bg-[#0b0e15] border-white/20 text-transparent hover:border-blue-600'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  </button>
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                      <span className="text-zinc-400">{step.stepNumber}</span>
                      <span className="font-semibold text-zinc-200">{step.moduleLabel}</span>
                      {reviewed && <span className="text-emerald-300 font-semibold">Reviewed</span>}
                    </div>
                    <div className="text-sm font-medium text-[#f5f5f2]">{step.title}</div>
                    <div className="text-xs text-zinc-400">{step.summary}</div>
                    <div className="text-[11px] text-zinc-400">{step.verificationHint}</div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0 pl-8 md:pl-0">
                  <button
                    type="button"
                    onClick={() => onOpenModule(step.moduleSlug)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-zinc-300 border border-white/10 hover:bg-white/[0.04] rounded-md cursor-pointer"
                  >
                    Launch {step.moduleLabel}
                    <ArrowRight className="w-3 h-3" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <form onSubmit={createWorkflow} className="flex flex-col sm:flex-row gap-2">
        <input
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="Start a new workflow (e.g., Maharashtra Warehouse Expansion)"
          className="flex-1 px-3 py-2 text-sm bg-[#0b0e15] border border-white/10 rounded-lg"
        />
        <button
          type="submit"
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          Create Workflow
        </button>
      </form>

      {/* Workflow Switcher */}
      <div className="flex flex-wrap items-center gap-2">
        {workflows.map((wf) => {
          const isSelected = wf.id === active.id;
          return (
            <div
              key={wf.id}
              className={`inline-flex items-center rounded-lg border text-xs ${
                isSelected
                  ? 'bg-[#f5f5f2] text-[#050507] border-[#f5f5f2]'
                  : 'bg-[#0b0e15] text-zinc-300 border-white/10 hover:bg-white/[0.04]'
              }`}
            >
              <button
                type="button"
                onClick={() => setActiveId(wf.id)}
                className="px-3 py-1.5 font-medium cursor-pointer"
              >
                {wf.name}
              </button>
              {workflows.length > 1 && (
                <button
                  type="button"
                  onClick={() => deleteWorkflow(wf.id)}
                  aria-label={`Delete workflow ${wf.name}`}
                  className={`pr-2 pl-1 py-1.5 cursor-pointer ${isSelected ? 'text-zinc-600 hover:text-white' : 'text-zinc-500 hover:text-red-200'}`}
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      <section className="bg-[#0b0e15] border border-white/10 rounded-xl p-5 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/10 pb-4">
          <div>
            <h2 className="text-base font-semibold text-[#f5f5f2]">{active.name}</h2>
            <div className="text-xs font-mono text-zinc-400 mt-0.5 tabular-nums">
              {completedCount} of {active.stages.length} stages approved · Sequential dependencies enforced
            </div>
          </div>
          <button
            type="button"
            onClick={() => resetWorkflow(active.id)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-300 border border-white/10 hover:bg-white/[0.04] rounded-md cursor-pointer self-start"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>
        </div>

        <div className="divide-y divide-white/[0.09]">
          {active.stages.map((stage, idx) => {
            const unlocked = stage.status === 'ready';
            const done = stage.status === 'approved';
            const hasOpenVeritasWarning = stage.moduleSlug === 'veritas' && openRealCases > 0 && !done;
            const hasOverdueChronosWarning =
              stage.moduleSlug === 'chronos' && overdueDeadlinesCount > 0 && !done;
            return (
              <div key={stage.id} className="py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                    <span className="text-zinc-400">0{idx + 1}</span>
                    <span className="text-zinc-500">·</span>
                    <span className="font-semibold text-zinc-200 uppercase">{stage.moduleSlug}</span>
                    <span className="text-zinc-500">·</span>
                    {stage.requiresApprovalGate ? (
                      <span className="text-amber-300 font-semibold">Human Approval Gate</span>
                    ) : null}
                    <span className="text-zinc-400">{liveSignal(stage.moduleSlug)}</span>
                  </div>
                  <div className="text-sm font-medium text-[#f5f5f2] flex items-center gap-2">
                    {done ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
                    ) : !unlocked ? (
                      <Lock className="w-4 h-4 text-zinc-500 shrink-0" />
                    ) : null}
                    <span>{stage.title}</span>
                  </div>
                  <div className="text-xs text-zinc-400">
                    {stage.notes}
                    {stage.completedAt ? ` · Signed off ${new Date(stage.completedAt).toISOString().slice(0, 16).replace('T', ' ')} UTC` : ''}
                  </div>
                  {hasOpenVeritasWarning && (
                    <div className="inline-flex items-center gap-1.5 text-xs text-amber-200 bg-amber-500/12 border border-amber-500/35 rounded px-2 py-1 mt-1">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      {openRealCases} real VERITAS case{openRealCases === 1 ? '' : 's'} still unresolved — verify evidence in VERITAS before approving this checklist gate.
                    </div>
                  )}
                  {hasOverdueChronosWarning && (
                    <div className="inline-flex items-center gap-1.5 text-xs text-red-200 bg-red-500/12 border border-red-500/35 rounded px-2 py-1 mt-1">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      {overdueDeadlinesCount} overdue CHRONOS deadline{overdueDeadlinesCount === 1 ? '' : 's'} require attention before closing this workflow.
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenModule(stage.moduleSlug)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-zinc-300 border border-white/10 hover:bg-white/[0.04] rounded-md cursor-pointer"
                  >
                    Open
                    <ArrowRight className="w-3 h-3" />
                  </button>
                  {unlocked && (
                    <button
                      type="button"
                      onClick={() => advanceStage(active.id, stage.id)}
                      className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
                    >
                      {hasOpenVeritasWarning
                        ? 'Approve Checklist (Open Cases)'
                        : hasOverdueChronosWarning
                          ? 'Approve Checklist (Overdue)'
                          : stage.requiresApprovalGate
                            ? 'Approve Gate'
                            : 'Mark Complete'}
                    </button>
                  )}
                  {done && (
                    <span className="text-xs font-mono text-emerald-300 px-2">Approved</span>
                  )}
                  {stage.status === 'pending' && (
                    <span className="text-xs font-mono text-zinc-400 px-2">
                      Blocked by 0{idx}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Transition history */}
        {active.history && active.history.length > 0 && (
          <div className="border-t border-white/10 pt-4 space-y-2">
            <div className="text-xs font-semibold text-zinc-300">Workflow Transition Log (Local)</div>
            <ul className="space-y-1 text-xs text-zinc-400 font-mono">
              {active.history.slice(0, 6).map((evt, idx) => (
                <li key={`${evt.timestamp}-${idx}`}>
                  {evt.timestamp.slice(0, 16).replace('T', ' ')} UTC · {evt.action} · {evt.stageTitle}
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </div>
  );
}
