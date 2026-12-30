import type { AegisRole, LegacyStoredRole } from '../types/aegis';

export interface RoleDefinition {
  role: AegisRole;
  label: string;
  shortLabel: string;
  description: string;
  level: number;
  permissions: {
    viewAllModules: boolean;
    editDocuments: boolean;
    runAiAnalysis: boolean;
    approveCases: boolean;
    editRegulatory: boolean;
    manageOrgSettings: boolean;
    manageRoles: boolean;
    exportReports: boolean;
    createBackup: boolean;
    restoreBackup: boolean;
    viewAuditTrail: boolean;
  };
}

export const ROLE_ORDER: readonly AegisRole[] = [
  'super_admin',
  'org_admin',
  'compliance_officer',
  'auditor',
  'reviewer',
  'employee',
] as const;

export const ROLE_DEFINITIONS: Record<AegisRole, RoleDefinition> = {
  super_admin: {
    role: 'super_admin',
    label: 'Super Admin',
    shortLabel: 'Super Admin',
    description: 'Full platform governance, role management, approvals, regulatory overrides, and backup recovery.',
    level: 100,
    permissions: {
      viewAllModules: true,
      editDocuments: true,
      runAiAnalysis: true,
      approveCases: true,
      editRegulatory: true,
      manageOrgSettings: true,
      manageRoles: true,
      exportReports: true,
      createBackup: true,
      restoreBackup: true,
      viewAuditTrail: true,
    },
  },
  org_admin: {
    role: 'org_admin',
    label: 'Organisation Admin',
    shortLabel: 'Org Admin',
    description: 'Manages organisation settings, team memberships, compliance policies, reports, and backups.',
    level: 80,
    permissions: {
      viewAllModules: true,
      editDocuments: true,
      runAiAnalysis: true,
      approveCases: false, // Server rules restrict final case approval to Super Admin / Reviewer allowlist
      editRegulatory: true,
      manageOrgSettings: true,
      manageRoles: true,
      exportReports: true,
      createBackup: true,
      restoreBackup: true,
      viewAuditTrail: true,
    },
  },
  compliance_officer: {
    role: 'compliance_officer',
    label: 'Compliance Officer',
    shortLabel: 'Compliance',
    description: 'Creates cases, uploads evidence, runs live regulatory monitoring, updates policies, and exports reports.',
    level: 60,
    permissions: {
      viewAllModules: true,
      editDocuments: true,
      runAiAnalysis: true,
      approveCases: false,
      editRegulatory: true,
      manageOrgSettings: false,
      manageRoles: false,
      exportReports: true,
      createBackup: true,
      restoreBackup: false,
      viewAuditTrail: true,
    },
  },
  reviewer: {
    role: 'reviewer',
    label: 'Reviewer',
    shortLabel: 'Reviewer',
    description: 'Reviews evidence submissions, verifies AI findings, and audits compliance outcomes.',
    level: 50,
    permissions: {
      viewAllModules: true,
      editDocuments: false,
      runAiAnalysis: true,
      approveCases: false, // Final approval still requires server-enforced admin status
      editRegulatory: false,
      manageOrgSettings: false,
      manageRoles: false,
      exportReports: true,
      createBackup: false,
      restoreBackup: false,
      viewAuditTrail: true,
    },
  },
  auditor: {
    role: 'auditor',
    label: 'Auditor',
    shortLabel: 'Auditor',
    description: 'Read-only access to all modules, evidence hashes, immutable audit logs, and PDF/Excel report exports.',
    level: 40,
    permissions: {
      viewAllModules: true,
      editDocuments: false,
      runAiAnalysis: false,
      approveCases: false,
      editRegulatory: false,
      manageOrgSettings: false,
      manageRoles: false,
      exportReports: true,
      createBackup: false,
      restoreBackup: false,
      viewAuditTrail: true,
    },
  },
  employee: {
    role: 'employee',
    label: 'Employee',
    shortLabel: 'Employee',
    description: 'Guided workspace access, document viewing, drafting inputs, and read-only compliance lookup.',
    level: 20,
    permissions: {
      viewAllModules: true,
      editDocuments: false,
      runAiAnalysis: true,
      approveCases: false,
      editRegulatory: false,
      manageOrgSettings: false,
      manageRoles: false,
      exportReports: false,
      createBackup: false,
      restoreBackup: false,
      viewAuditTrail: false,
    },
  },
};

export type PermissionKey = keyof RoleDefinition['permissions'];

export function normalizeRole(
  rawRole: AegisRole | LegacyStoredRole | string | undefined | null,
  isPlatformAdmin: boolean
): AegisRole {
  if (isPlatformAdmin) return 'super_admin';
  if (!rawRole) return 'compliance_officer';
  const cleaned = rawRole.toLowerCase().trim();
  if (cleaned === 'analyst') return 'compliance_officer';
  if (cleaned in ROLE_DEFINITIONS) {
    return cleaned as AegisRole;
  }
  return 'employee';
}

export function getRoleDefinition(role: AegisRole): RoleDefinition {
  return ROLE_DEFINITIONS[role] || ROLE_DEFINITIONS.employee;
}

export function hasPermission(
  role: AegisRole,
  permission: PermissionKey,
  isPlatformAdmin = false
): boolean {
  if (isPlatformAdmin) return true;
  if (permission === 'approveCases') return false; // Enforced strictly server-side by Firestore rules
  return ROLE_DEFINITIONS[role]?.permissions[permission] ?? false;
}

export const MODULE_ACCESS_NOTES: Record<string, { label: string; minRole: AegisRole }> = {
  overview: { label: 'Overview & Hub', minRole: 'employee' },
  genesis: { label: 'GENESIS Onboarding', minRole: 'employee' },
  regulus: { label: 'REGULUS Monitor', minRole: 'employee' },
  oracle: { label: 'ORACLE Eligibility', minRole: 'employee' },
  atlas: { label: 'ATLAS Compare', minRole: 'employee' },
  veritas: { label: 'VERITAS Evidence', minRole: 'auditor' },
  scribe: { label: 'SCRIBE Drafter', minRole: 'employee' },
  nexus: { label: 'NEXUS Orchestrator', minRole: 'employee' },
  chronos: { label: 'CHRONOS Deadlines', minRole: 'employee' },
  sentinel: { label: 'SENTINEL Risks', minRole: 'auditor' },
  prism: { label: 'PRISM Readiness', minRole: 'employee' },
  archive: { label: 'VAULT Evidence Archive', minRole: 'auditor' },
  lexicon: { label: 'LEXICON Assistant', minRole: 'employee' },
  audit: { label: 'Audit, RBAC & Recovery', minRole: 'auditor' },
};
