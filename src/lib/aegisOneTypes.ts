import type { AegisRole, ConfidenceLevel, DataOrigin, SeverityLevel } from '../types/aegis';

export type AegisOneAgentId = 'regulatory' | 'compliance' | 'risk' | 'document';

export type AegisOneSourceOrigin = 'verified_record' | 'ai_analysis' | 'web_grounded';

export type AegisOneIntent =
  | 'regulatory_check'
  | 'compliance_status'
  | 'risk_triage'
  | 'document_evidence'
  | 'cross_module_workflow'
  | 'general_guidance';

export type AegisOneActionType =
  | 'navigate_module'
  | 'inspect_case'
  | 'create_deadline'
  | 'verify_regulatory_update'
  | 'open_search';

export type AegisOneActionStatus =
  | 'pending_approval'
  | 'approved'
  | 'rejected'
  | 'executed'
  | 'failed';

export interface AegisOneCitation {
  label: string;
  url?: string;
  recordRef?: string;
  module?: string;
  sourceOrigin: AegisOneSourceOrigin;
  dataOrigin?: DataOrigin;
}

export interface AegisOneAgentReport {
  agentId: AegisOneAgentId;
  name: string;
  roleTitle: string;
  status: 'active' | 'skipped' | 'restricted';
  summary: string;
  findings: string[];
  confidence: ConfidenceLevel;
  sourceOrigin: AegisOneSourceOrigin;
  citations: AegisOneCitation[];
}

export interface AegisOneRecommendation {
  id: string;
  title: string;
  rationale: string;
  module: string;
  priority: SeverityLevel;
  evidenceRefs: string[];
  sourceOrigin: AegisOneSourceOrigin;
  requiresApproval: boolean;
}

export interface AegisOneProposedAction {
  id: string;
  title: string;
  description: string;
  actionType: AegisOneActionType;
  targetModule: string;
  riskLevel: SeverityLevel;
  requiresHumanApproval: boolean;
  status: AegisOneActionStatus;
  createdAt: string;
  traceId: string;
  payload?: {
    caseId?: string;
    updateId?: string;
    deadlineTitle?: string;
    deadlineAuthority?: string;
    deadlineJurisdiction?: string;
    deadlineDueDate?: string;
    deadlineNotes?: string;
    searchQuery?: string;
  };
  decidedBy?: string;
  decidedAt?: string;
  resultNote?: string;
}

export interface AegisOneRetrievedRecord {
  id: string;
  category: string;
  title: string;
  module: string;
  dataOrigin?: DataOrigin;
  entityId?: string;
  snippet: string;
  sourceUrl?: string;
}

export interface AegisOneOrchestrateRequest {
  question: string;
  activeModule: string;
  orgScopeLabel: string;
  userRole: AegisRole;
  isPlatformAdmin: boolean;
  workspaceContext: string;
  verifiedContextUrls: string[];
  retrievedRecords: Array<{
    id: string;
    category: string;
    title: string;
    module: string;
    dataOrigin?: DataOrigin;
    snippet: string;
  }>;
  authorizedModules: string[];
  restrictedModules: string[];
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  useWebSearch?: boolean;
  detailMode?: 'concise' | 'detailed';
  multiAgent?: boolean;
}

export interface AegisOneOrchestrateResponse {
  traceId: string;
  reply: string;
  intent: AegisOneIntent;
  activeModule: string;
  activatedAgents: AegisOneAgentReport[];
  recommendations: AegisOneRecommendation[];
  proposedActions: AegisOneProposedAction[];
  sourceReferences: AegisOneCitation[];
  limitations: string[];
  missingData: string[];
  confidence: ConfidenceLevel;
  humanVerificationStatus: 'pending_human_review';
  followUpSuggestions: string[];
  model: string;
  routingTier: string;
  cached: boolean;
  cacheAgeSeconds: number;
  totalMs: number;
  totalTokens: number | null;
  retrievedAt: string;
  rbacNotice?: string;
  suggestedModule: string;
}

export interface AegisOneSessionTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  mode?: 'orchestrated' | 'stream';
  traceId?: string;
  model?: string;
  cached?: boolean;
  totalMs?: number;
  intent?: AegisOneIntent;
  suggestedModule?: string;
  confidence?: ConfidenceLevel;
  activatedAgents?: Array<{
    agentId: AegisOneAgentId;
    name: string;
    status: 'active' | 'skipped' | 'restricted';
    summary: string;
    sourceOrigin: AegisOneSourceOrigin;
  }>;
  citationsCount?: number;
}

export interface AegisOneConversationSession {
  id: string;
  ownerId: string;
  title: string;
  activeModule: string;
  orgScopeLabel: string;
  storageOrigin: 'firestore' | 'session';
  turns: AegisOneSessionTurn[];
  pendingActions: AegisOneProposedAction[];
  createdAt?: unknown;
  updatedAt?: unknown;
}
