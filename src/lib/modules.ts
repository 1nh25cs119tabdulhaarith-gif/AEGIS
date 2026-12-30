export type ModuleCategory = 'Regulations' | 'Documents' | 'Workflows' | 'Risk';

export type ModuleSlug =
  | 'regulus'
  | 'veritas'
  | 'scribe'
  | 'atlas'
  | 'chronos'
  | 'sentinel'
  | 'oracle'
  | 'nexus'
  | 'lexicon'
  | 'prism'
  | 'vault'
  | 'genesis';

export interface AegisModuleDef {
  id: ModuleSlug;
  number: string;
  name: string;
  title: string;
  category: ModuleCategory;
  cover: string;
  spine: string;
  endpaper: string;
  ink: string;
  spineInk: string;
  shortDesc: string;
  orbitAngleDeg: number;
  orbitRadiusX: number; // % of viewport half-width
  orbitRadiusY: number; // % of viewport half-height
  tiltDeg: number;
  floatDelaySec: number;
  floatDurationSec: number;
}

export const MODULE_CATEGORIES: readonly ('All' | ModuleCategory)[] = [
  'All',
  'Regulations',
  'Documents',
  'Workflows',
  'Risk',
] as const;

export const AEGIS_MODULES: readonly AegisModuleDef[] = [
  {
    id: 'regulus',
    number: '01',
    name: 'REGULUS',
    title: 'Regulatory Intelligence',
    category: 'Regulations',
    cover: '#1d4fd6',
    spine: '#153ba3',
    endpaper: '#f4f1ea',
    ink: '#f8f7f2',
    spineInk: '#dce6ff',
    shortDesc: 'Identify applicable requirements, official procedures, and evidence-backed citations.',
    orbitAngleDeg: -148,
    orbitRadiusX: 42,
    orbitRadiusY: 33,
    tiltDeg: -6,
    floatDelaySec: 0,
    floatDurationSec: 7.2,
  },
  {
    id: 'veritas',
    number: '02',
    name: 'VERITAS',
    title: 'Evidence Intelligence',
    category: 'Risk',
    cover: '#f5e72d',
    spine: '#d6c61b',
    endpaper: '#141414',
    ink: '#141414',
    spineInk: '#141414',
    shortDesc: 'Cross-check claims against documents, flag contradictions, and track human approvals.',
    orbitAngleDeg: -116,
    orbitRadiusX: 39,
    orbitRadiusY: 40,
    tiltDeg: 5,
    floatDelaySec: 0.9,
    floatDurationSec: 6.8,
  },
  {
    id: 'scribe',
    number: '03',
    name: 'SCRIBE',
    title: 'Document Intelligence',
    category: 'Documents',
    cover: '#f26b1d',
    spine: '#c9520f',
    endpaper: '#141414',
    ink: '#141414',
    spineInk: '#fff2e8',
    shortDesc: 'Upload, classify, extract fields, and prepare traceable application drafts.',
    orbitAngleDeg: -64,
    orbitRadiusX: 40,
    orbitRadiusY: 40,
    tiltDeg: -5,
    floatDelaySec: 1.4,
    floatDurationSec: 7.8,
  },
  {
    id: 'atlas',
    number: '04',
    name: 'ATLAS',
    title: 'Expansion Intelligence',
    category: 'Regulations',
    cover: '#1f4a3a',
    spine: '#163629',
    endpaper: '#efe6d4',
    ink: '#f4f1ea',
    spineInk: '#d2e6dc',
    shortDesc: 'Compare regulatory requirements across Indian states and document reuse pathways.',
    orbitAngleDeg: -32,
    orbitRadiusX: 43,
    orbitRadiusY: 32,
    tiltDeg: 7,
    floatDelaySec: 0.4,
    floatDurationSec: 8.1,
  },
  {
    id: 'chronos',
    number: '05',
    name: 'CHRONOS',
    title: 'Deadline Intelligence',
    category: 'Workflows',
    cover: '#c9b8ee',
    spine: '#a995d8',
    endpaper: '#f7d23e',
    ink: '#141414',
    spineInk: '#141414',
    shortDesc: 'Manage compliance calendars, overdue tracking, and ICS exports in Asia/Kolkata time.',
    orbitAngleDeg: -4,
    orbitRadiusX: 45,
    orbitRadiusY: 34,
    tiltDeg: -4,
    floatDelaySec: 1.8,
    floatDurationSec: 6.9,
  },
  {
    id: 'sentinel',
    number: '06',
    name: 'SENTINEL',
    title: 'Risk Intelligence',
    category: 'Risk',
    cover: '#17171a',
    spine: '#000000',
    endpaper: '#d7ff3a',
    ink: '#f4f1ea',
    spineInk: '#d7ff3a',
    shortDesc: 'Surface compliance gaps, expired evidence, overdue policies, and escalation paths.',
    orbitAngleDeg: 28,
    orbitRadiusX: 43,
    orbitRadiusY: 34,
    tiltDeg: 6,
    floatDelaySec: 0.7,
    floatDurationSec: 7.4,
  },
  {
    id: 'oracle',
    number: '07',
    name: 'ORACLE',
    title: 'Eligibility Intelligence',
    category: 'Regulations',
    cover: '#ecebe6',
    spine: '#cfccc4',
    endpaper: '#1a1a1a',
    ink: '#141414',
    spineInk: '#141414',
    shortDesc: 'Evaluate Indian registration applicability with transparent, deterministic rules.',
    orbitAngleDeg: 58,
    orbitRadiusX: 39,
    orbitRadiusY: 41,
    tiltDeg: -6,
    floatDelaySec: 2.1,
    floatDurationSec: 7.6,
  },
  {
    id: 'nexus',
    number: '08',
    name: 'NEXUS',
    title: 'Workflow Intelligence',
    category: 'Workflows',
    cover: '#ec3d8c',
    spine: '#bf2a6c',
    endpaper: '#ffe066',
    ink: '#ffffff',
    spineInk: '#ffe6f0',
    shortDesc: 'Coordinate multi-stage compliance workflows with dependencies and approval gates.',
    orbitAngleDeg: 90,
    orbitRadiusX: 40,
    orbitRadiusY: 41,
    tiltDeg: 4,
    floatDelaySec: 1.1,
    floatDurationSec: 7.1,
  },
  {
    id: 'lexicon',
    number: '09',
    name: 'LEXICON',
    title: 'Voice Intelligence',
    category: 'Workflows',
    cover: '#f0491f',
    spine: '#c23612',
    endpaper: '#141414',
    ink: '#141414',
    spineInk: '#ffe7de',
    shortDesc: 'Speak in your preferred Indian language with real audio waveform feedback.',
    orbitAngleDeg: 122,
    orbitRadiusX: 39,
    orbitRadiusY: 41,
    tiltDeg: -5,
    floatDelaySec: 0.2,
    floatDurationSec: 6.6,
  },
  {
    id: 'prism',
    number: '10',
    name: 'PRISM',
    title: 'Analytical Intelligence',
    category: 'Risk',
    cover: '#b9b7b2',
    spine: '#8f8d88',
    endpaper: '#141414',
    ink: '#141414',
    spineInk: '#141414',
    shortDesc: 'Measure real-only readiness formulas, evidence coverage, and compliance posture.',
    orbitAngleDeg: 152,
    orbitRadiusX: 43,
    orbitRadiusY: 34,
    tiltDeg: 6,
    floatDelaySec: 1.6,
    floatDurationSec: 7.9,
  },
  {
    id: 'vault',
    number: '11',
    name: 'VAULT',
    title: 'Document Vault',
    category: 'Documents',
    cover: '#f4f0e6',
    spine: '#d8d2c3',
    endpaper: '#d62b20',
    ink: '#141414',
    spineInk: '#141414',
    shortDesc: 'Organize versioned documents, SHA-256 hashes, and real-only workspace exports.',
    orbitAngleDeg: 176,
    orbitRadiusX: 45,
    orbitRadiusY: 34,
    tiltDeg: -7,
    floatDelaySec: 0.5,
    floatDurationSec: 7.3,
  },
  {
    id: 'genesis',
    number: '12',
    name: 'GENESIS',
    title: 'Business Onboarding',
    category: 'Documents',
    cover: '#efe6d4',
    spine: '#1f4fd6',
    endpaper: '#f26b1d',
    ink: '#141414',
    spineInk: '#ffffff',
    shortDesc: 'Capture business context through voice, free text, or guided structured forms.',
    orbitAngleDeg: -178,
    orbitRadiusX: 45,
    orbitRadiusY: 12,
    tiltDeg: 5,
    floatDelaySec: 1.3,
    floatDurationSec: 8.2,
  },
] as const;

export function getModuleBySlug(slug: string): AegisModuleDef | undefined {
  return AEGIS_MODULES.find((m) => m.id === slug);
}
