export type VeritasStatus =
  | 'Pending'
  | 'Under Review'
  | 'Needs More Evidence'
  | 'Resolved'
  | 'Rejected';

export type VeritasCategory =
  | 'location_mismatch'
  | 'expired_document'
  | 'identity_conflict'
  | 'registration_gap';

export type DataOrigin = 'real' | 'demo';

export type SeverityLevel = 'high' | 'medium' | 'low';

export type ConfidenceLevel = 'high' | 'medium' | 'low';

export type ValidityStatus = 'valid' | 'expired' | 'not_applicable' | 'missing_expiry';

export type ResolutionAction =
  | 'correct_profile'
  | 'replace_document'
  | 'submit_addendum'
  | 'dispute_flag'
  | 'provide_clarification';

export type ResolutionDecision =
  | 'submitted'
  | 'approved'
  | 'rejected'
  | 'needs_more_evidence'
  | 'superseded';

export type DocumentRole =
  | 'primary_evidence'
  | 'replacement'
  | 'supporting_resolution';

export type ExtractionMethod = 'gemini_api' | 'deterministic_parser' | 'demo_seed';

export type RegulusStatus = 'Compliant' | 'Attention Needed' | 'Under Review';

export type AegisRole =
  | 'super_admin'
  | 'org_admin'
  | 'compliance_officer'
  | 'auditor'
  | 'reviewer'
  | 'employee';

export type LegacyStoredRole = 'analyst' | 'reviewer';

export type VerificationStatus = 'pending_human_review' | 'verified' | 'dismissed';

export type SystemAuditCategory =
  | 'document_upload'
  | 'data_modification'
  | 'ai_analysis'
  | 'approval_decision'
  | 'user_access'
  | 'regulatory_update'
  | 'backup_recovery';

export interface ExplainableSourceRef {
  label: string;
  url?: string;
  date?: string;
  module?: string;
}

export interface ExplainableFinding {
  explanation: string;
  supportingEvidence: string[];
  sourceReferences: ExplainableSourceRef[];
  confidence: ConfidenceLevel;
  uncertaintyNote?: string;
  limitations?: string[];
  modelUsed?: string;
  sourceTypeLabel?: string;
  humanVerificationStatus: VerificationStatus;
  retrievedAt: string;
}

export interface OrganisationSettings {
  deadlineAlertDays?: number;
  retentionDays?: number;
  monitoredStates?: string[];
  autoNotifyHighRisk?: boolean;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  role: LegacyStoredRole | AegisRole;
  orgId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Organisation {
  id: string;
  ownerId: string;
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
  deadlineAlertDays?: number;
  retentionDays?: number;
  monitoredStates?: string[];
  autoNotifyHighRisk?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OrgMembership {
  id: string;
  orgId: string;
  orgName: string;
  ownerId: string;
  userEmail: string;
  userUid?: string;
  role: AegisRole;
  status: 'active' | 'invited' | 'revoked';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SystemAuditEvent {
  id: string;
  ownerId: string;
  orgId?: string;
  category: SystemAuditCategory;
  module: string;
  action: string;
  actorName: string;
  actorRole: string;
  entityRef: string;
  details: string;
  createdAt?: unknown;
}

export type RegulatoryChangeType = 'new_regulation' | 'amendment' | 'deadline_notice' | 'circular';

export interface RegulatoryChangeRecord {
  id: string;
  ownerId: string;
  title: string;
  authority: string;
  jurisdiction: string;
  country: string;
  state: string;
  industry: string;
  changeType: RegulatoryChangeType;
  publicationDate: string;
  summary: string;
  explanation: string;
  supportingEvidence: string[];
  sourceUrl: string;
  affectedIndustries: string[];
  affectedOrgIds: string[];
  confidence: ConfidenceLevel;
  humanVerificationStatus: VerificationStatus;
  retrievedAt: string;
  dataOrigin: DataOrigin;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type NotificationCategory =
  | 'deadline_upcoming'
  | 'deadline_overdue'
  | 'regulatory_change'
  | 'high_risk'
  | 'pending_approval';

export interface SmartNotification {
  id: string;
  category: NotificationCategory;
  severity: SeverityLevel;
  title: string;
  message: string;
  targetModule: string;
  targetEntityId?: string;
  orgId?: string;
  timestampIso: string;
  actionLabel: string;
  dataOrigin: DataOrigin;
  sourceModule?: string;
  evaluationDate?: string;
  humanActionRequired?: boolean;
}

export interface GlobalSearchResult {
  id: string;
  category:
    | 'module'
    | 'case'
    | 'document'
    | 'policy'
    | 'research'
    | 'regulatory_update'
    | 'deadline'
    | 'risk'
    | 'organisation'
    | 'audit';
  title: string;
  subtitle: string;
  snippet: string;
  targetModule: string;
  entityId?: string;
  severity?: SeverityLevel;
  dataOrigin?: DataOrigin;
  score: number;
}

export interface BackupManifest {
  id: string;
  ownerId: string;
  orgScope: string;
  schemaVersion: string;
  sha256: string;
  totalRecords: number;
  summaryText: string;
  createdAt?: unknown;
}

export interface AssistantResponsePayload {
  reply: string;
  explanation: string;
  supportingEvidence: string[];
  sourceReferences: ExplainableSourceRef[];
  confidence: ConfidenceLevel;
  uncertaintyNote: string;
  suggestedModule: string;
  suggestedWorkflow: string[];
  humanVerificationStatus: VerificationStatus;
  retrievedAt: string;
  model: string;
}

export interface VeritasCase {
  id: string;
  ownerId: string;
  orgId?: string;
  caseNumber: string;
  title: string;
  category: VeritasCategory;
  dataOrigin: DataOrigin;
  severity: SeverityLevel;
  status: VeritasStatus;
  entityName: string;
  claimField: string;
  claimValue: string;
  claimSource: string;
  claimExcerpt: string;
  evidenceField: string;
  evidenceValue: string;
  evidenceSource: string;
  evidenceExcerpt: string;
  neutralFinding: string;
  uploadDate: string;
  expiryDate: string;
  referenceDate: string;
  validityStatus: ValidityStatus;
  daysDelta: number;
  documentName: string;
  documentVersion: number;
  supportingDocsCount: number;
  resolutionCount: number;
  isApproved: boolean;
  approvedByUid: string;
  approvedByName: string;
  createdAt?: string | unknown;
  updatedAt?: string | unknown;
}

export interface ResolutionRecord {
  id: string;
  caseId: string;
  ownerId: string;
  submitterName: string;
  actionTaken: ResolutionAction;
  explanation: string;
  supportingDocIds: string[];
  supportingDocSummary: string;
  decision: ResolutionDecision;
  reviewerUid: string;
  reviewerName: string;
  reviewNotes: string;
  createdAt?: string | unknown;
  updatedAt?: string | unknown;
}

export interface CaseDocument {
  id: string;
  caseId: string;
  ownerId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  docRole: DocumentRole;
  version: number;
  uploadDate: string;
  expiryDate: string;
  extractedLocation: string;
  extractedExcerpt: string;
  extractionMethod: ExtractionMethod;
  sha256: string;
  createdAt?: string | unknown;
}

export interface AuditLog {
  id: string;
  caseId: string;
  ownerId: string;
  actorName: string;
  actorRole: 'analyst' | 'reviewer' | 'admin' | 'system';
  action: string;
  previousStatus: string;
  newStatus: string;
  details: string;
  createdAt?: string | unknown;
}

export interface RegulusPolicy {
  id: string;
  ownerId: string;
  code: string;
  title: string;
  jurisdiction: string;
  country?: string;
  state?: string;
  industry?: string;
  requirementType?: 'mandatory' | 'recommendation';
  sourceUrl?: string;
  lastCheckedDate?: string;
  category: string;
  status: RegulusStatus;
  nextReviewDate: string;
  summary: string;
  dataOrigin: DataOrigin;
  createdAt?: string | unknown;
  updatedAt?: string | unknown;
}

export interface RegulusAuditLog {
  id: string;
  policyId: string;
  ownerId: string;
  actorName: string;
  action: string;
  previousStatus: string;
  newStatus: string;
  details: string;
  createdAt?: string | unknown;
}

export interface GroundedCitation {
  url: string;
  title?: string;
}

export interface ResearchRecord {
  id: string;
  ownerId: string;
  query: string;
  country: string;
  state: string;
  industry: string;
  summaryMarkdown: string;
  citationsCount: number;
  citationUrls: string[];
  retrievedAt: string;
  createdAt?: string | unknown;
}

export interface ExtractedDocumentPayload {
  entityName: string;
  documentType: string;
  detectedLocation: string;
  locationExcerpt: string;
  expiryDate: string;
  expiryExcerpt: string;
  issueDate: string;
  summaryExcerpt: string;
  uncertaintyNotes?: string;
  missingFields?: string[];
  retrievedAt?: string;
  extractionMethod: 'gemini_api' | 'deterministic_parser';
}

export interface ContradictionAssessment {
  claim: string;
  supportingEvidence: string;
  contradictoryEvidence: string;
  sourceDocument: string;
  relevantDate: string;
  explanation: string;
  confidence: ConfidenceLevel;
  uncertaintyNote: string;
  missingEvidence: string[];
  recommendedAction: string;
  status: VeritasStatus;
}

export const FIELD_LIMITS = {
  title: 160,
  entityName: 160,
  field: 100,
  value: 240,
  source: 240,
  excerpt: 800,
  neutralFinding: 1000,
  explanationMin: 15,
  explanationMax: 2000,
  reviewNotesMax: 1000,
  docExcerptMax: 3500,
  supportingDocIdsMax: 10,
  maxUploadBytes: 10 * 1024 * 1024, // 10 MB
} as const;

export const ALLOWED_UPLOAD_EXTENSIONS = [
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.txt',
  '.csv',
  '.md',
  '.json',
  '.log',
] as const;

export const ADMIN_EMAIL = '1nh25cs119tabdulhaarith@gmail.com';

export type DeadlineType = 'verified' | 'target' | 'suggested';

export type DeadlineStatus = 'open' | 'completed' | 'dismissed';

export interface ComplianceDeadline {
  id: string;
  ownerId: string;
  title: string;
  authority: string;
  jurisdiction: string;
  dueDate: string; // YYYY-MM-DD (interpreted in Asia/Kolkata)
  deadlineType: DeadlineType;
  status: DeadlineStatus;
  notes: string;
  sourceUrl?: string;
  dataOrigin: DataOrigin;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface IndianLanguageOption {
  code: string;
  label: string;
  nativeLabel: string;
}

export const INDIAN_LANGUAGES: readonly IndianLanguageOption[] = [
  { code: 'en-IN', label: 'English (India)', nativeLabel: 'English' },
  { code: 'hi-IN', label: 'Hindi', nativeLabel: 'हिन्दी' },
  { code: 'kn-IN', label: 'Kannada', nativeLabel: 'ಕನ್ನಡ' },
  { code: 'te-IN', label: 'Telugu', nativeLabel: 'తెలుగు' },
  { code: 'ta-IN', label: 'Tamil', nativeLabel: 'தமிழ்' },
  { code: 'ml-IN', label: 'Malayalam', nativeLabel: 'മലയാളം' },
  { code: 'mr-IN', label: 'Marathi', nativeLabel: 'मराठी' },
  { code: 'bn-IN', label: 'Bengali', nativeLabel: 'বাংলা' },
] as const;

export const INDIAN_STATES = [
  'Karnataka',
  'Maharashtra',
  'Tamil Nadu',
  'Telangana',
  'Delhi',
  'Gujarat',
  'Haryana',
  'Uttar Pradesh',
  'West Bengal',
  'Kerala',
  'Rajasthan',
  'Andhra Pradesh',
  'Punjab',
  'Goa',
] as const;

export type EntityStructure =
  | 'proprietorship'
  | 'partnership'
  | 'llp'
  | 'private_limited'
  | 'public_limited'
  | 'opc'
  | 'trust_ngo';

export interface BusinessProfileInput {
  entityName: string;
  primaryState: string;
  operatingStates: string[];
  entityType: EntityStructure;
  industry: string;
  annualTurnoverInr: number;
  employeeCount: number;
  interstateSupply: boolean;
  exportsGoods: boolean;
  handlesFood: boolean;
  hasPhysicalPremises: boolean;
  isManufacturing: boolean;
}

export type EligibilityRuleStatus = 'applicable' | 'review' | 'not_triggered';

export interface EligibilityRuleResult {
  id: string;
  name: string;
  authority: string;
  status: EligibilityRuleStatus;
  ruleBasis: string;
  reason: string;
  requiredDocuments: string[];
  officialPortal: string;
}

export interface RiskItem {
  id: string;
  source: 'VERITAS' | 'REGULUS' | 'CHRONOS';
  severity: SeverityLevel;
  title: string;
  summary: string;
  escalationPath: string;
  linkedCaseId?: string;
  linkedPolicyId?: string;
  linkedPolicyCode?: string;
  linkedDeadlineId?: string;
  evaluationDate?: string;
  dataOrigin: DataOrigin;
}

export interface ReadinessMetrics {
  scope: 'real_only' | 'demo_preview';
  score: number | null; // null when zero real records exist
  excludedDemoCount: number;
  casesTotal: number;
  casesResolved: number;
  expiredDocsCount: number;
  openConflictsCount: number;
  policiesTotal: number;
  policiesCompliant: number;
  overduePoliciesCount: number;
  evidenceCoveragePct: number;
  deadlinesOpenCount: number;
  deadlinesOverdueCount: number;
  formulaNote: string;
}

export interface VeritasScanIssue {
  id: string;
  caseId: string;
  caseNumber: string;
  code:
    | 'expiry_status_drift'
    | 'unflagged_location_mismatch'
    | 'missing_approval_gate'
    | 'cross_case_entity_conflict';
  severity: SeverityLevel;
  message: string;
  dataOrigin: DataOrigin;
}

export interface VeritasScanReport {
  scannedAtUtc: string;
  totalCasesScanned: number;
  realCasesScanned: number;
  demoCasesScanned: number;
  issues: VeritasScanIssue[];
}

export interface GenesisExtractionResult {
  name: string;
  state: string;
  jurisdiction: string;
  industry: string;
  entityType: string;
  annualTurnoverInr: number | null;
  employeeCount: number | null;
  exportsGoods: boolean | null;
  handlesFood: boolean | null;
  hasPhysicalPremises: boolean | null;
  missingFields: string[];
  notes: string;
  retrievedAt: string;
}

export interface AtlasComparisonResult {
  primaryState: string;
  targetState: string;
  industry: string;
  businessActivity: string;
  summaryMarkdown: string;
  citations: GroundedCitation[];
  retrievedAt: string;
  disclaimer: string;
}

export interface VoiceTranscriptionResult {
  transcript: string;
  languageCode: string;
  languageName: string;
  model: string;
  transcribedAt: string;
}
