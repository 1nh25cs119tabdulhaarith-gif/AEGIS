import { useMemo, useState } from 'react';
import { Download, FileJson, History, Search } from 'lucide-react';
import type {
  AuditLog,
  RegulusAuditLog,
  SystemAuditCategory,
  SystemAuditEvent,
} from '../types/aegis';
import { formatTimestamp, toEpochMs } from '../lib/veritasStore';

export interface UnifiedAuditItem {
  id: string;
  stream: 'SYSTEM' | 'VERITAS' | 'REGULUS';
  module: string;
  category: string;
  action: string;
  actorName: string;
  actorRole: string;
  entityRef: string;
  details: string;
  timestamp: unknown;
  epochMs: number;
  caseId?: string;
}

export function buildUnifiedAuditTimeline(params: {
  auditsByCase: Record<string, AuditLog[]>;
  regulusAuditLogs: RegulusAuditLog[];
  systemAuditLogs: SystemAuditEvent[];
}): UnifiedAuditItem[] {
  const items: UnifiedAuditItem[] = [
    ...Object.entries(params.auditsByCase).flatMap(([caseId, logs]) =>
      logs.map((log) => ({
        id: `v-${log.id}`,
        stream: 'VERITAS' as const,
        module: 'VERITAS',
        category: log.action.includes('approv') || log.action.includes('reject')
          ? 'approval_decision'
          : log.action.includes('document') || log.action.includes('resolution')
            ? 'document_upload'
            : 'data_modification',
        action: log.action,
        actorName: log.actorName,
        actorRole: log.actorRole,
        entityRef: caseId,
        details: log.previousStatus
          ? `${log.previousStatus} → ${log.newStatus}: ${log.details}`
          : log.details,
        timestamp: log.createdAt,
        epochMs: toEpochMs(log.createdAt),
        caseId,
      }))
    ),
    ...params.regulusAuditLogs.map((log) => ({
      id: `r-${log.id}`,
      stream: 'REGULUS' as const,
      module: 'REGULUS',
      category: 'regulatory_update',
      action: log.action,
      actorName: log.actorName,
      actorRole: 'user',
      entityRef: log.policyId,
      details: log.previousStatus
        ? `${log.previousStatus} → ${log.newStatus}: ${log.details}`
        : log.details,
      timestamp: log.createdAt,
      epochMs: toEpochMs(log.createdAt),
    })),
    ...params.systemAuditLogs.map((log) => ({
      id: `s-${log.id}`,
      stream: 'SYSTEM' as const,
      module: (log.module || 'SYSTEM').toUpperCase(),
      category: log.category,
      action: log.action,
      actorName: log.actorName,
      actorRole: log.actorRole,
      entityRef: log.entityRef,
      details: log.details,
      timestamp: log.createdAt,
      epochMs: toEpochMs(log.createdAt),
    })),
  ];

  return items.sort((a, b) => b.epochMs - a.epochMs);
}

interface ActivityAuditTimelineProps {
  auditsByCase: Record<string, AuditLog[]>;
  regulusAuditLogs: RegulusAuditLog[];
  systemAuditLogs: SystemAuditEvent[];
  compact?: boolean;
  maxItems?: number;
  onInspectCase?: (caseId: string) => void;
  onViewAll?: () => void;
}

function escapeCsvCell(value: string): string {
  const safe = value.replace(/"/g, '""');
  return `"${safe}"`;
}

export function ActivityAuditTimeline({
  auditsByCase,
  regulusAuditLogs,
  systemAuditLogs,
  compact = false,
  maxItems,
  onInspectCase,
  onViewAll,
}: ActivityAuditTimelineProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [moduleFilter, setModuleFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | SystemAuditCategory>('all');
  const [streamFilter, setStreamFilter] = useState<'all' | 'SYSTEM' | 'VERITAS' | 'REGULUS'>('all');

  const allItems = useMemo(
    () =>
      buildUnifiedAuditTimeline({
        auditsByCase,
        regulusAuditLogs,
        systemAuditLogs,
      }),
    [auditsByCase, regulusAuditLogs, systemAuditLogs]
  );

  const availableModules = useMemo(() => {
    const set = new Set<string>();
    for (const item of allItems) set.add(item.module);
    return Array.from(set).sort();
  }, [allItems]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = allItems.filter((item) => {
      if (moduleFilter !== 'all' && item.module !== moduleFilter) return false;
      if (streamFilter !== 'all' && item.stream !== streamFilter) return false;
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (q) {
        const hay = `${item.module} ${item.action} ${item.actorName} ${item.entityRef} ${item.details}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return maxItems ? list.slice(0, maxItems) : list;
  }, [allItems, categoryFilter, maxItems, moduleFilter, searchQuery, streamFilter]);

  function exportCsv() {
    const header = ['TimestampUTC', 'Stream', 'Module', 'Category', 'Action', 'Actor', 'Role', 'EntityRef', 'Details'];
    const rows = filtered.map((item) => [
      formatTimestamp(item.timestamp),
      item.stream,
      item.module,
      item.category,
      item.action,
      item.actorName,
      item.actorRole,
      item.entityRef,
      item.details,
    ]);
    const csv = [header, ...rows].map((row) => row.map((cell) => escapeCsvCell(String(cell || ''))).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aegis-audit-timeline-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function exportJson() {
    const payload = {
      exportedAtUtc: new Date().toISOString(),
      totalEvents: filtered.length,
      events: filtered.map((item) => ({
        id: item.id,
        timestampUtc: formatTimestamp(item.timestamp),
        stream: item.stream,
        module: item.module,
        category: item.category,
        action: item.action,
        actorName: item.actorName,
        actorRole: item.actorRole,
        entityRef: item.entityRef,
        details: item.details,
      })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aegis-audit-timeline-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const streamTone = (stream: UnifiedAuditItem['stream']) => {
    if (stream === 'VERITAS') return 'bg-amber-500/12 text-amber-200 border-amber-500/35';
    if (stream === 'REGULUS') return 'bg-[#1d4fd6]/15 text-[#a9c6ff] border-[#60a5fa]/35';
    return 'bg-[#151924] text-zinc-300 border-white/10';
  };

  return (
    <section className="space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <History className="w-4 h-4 text-zinc-300 shrink-0" />
          <div>
            <h2 className={compact ? 'text-base font-semibold text-[#f5f5f2]' : 'text-lg font-semibold text-[#f5f5f2]'}>
              {compact ? 'Centralised Activity & Audit Timeline' : 'Unified Activity & Audit Timeline'}
            </h2>
            {!compact && (
              <p className="text-xs text-zinc-400">
                Chronological feed across System, VERITAS, and REGULUS audit streams ({allItems.length} total recorded events).
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!compact && filtered.length > 0 && (
            <>
              <button
                type="button"
                onClick={exportCsv}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-zinc-300 bg-[#0b0e15] border border-white/10 hover:bg-white/[0.04] rounded-md cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                CSV
              </button>
              <button
                type="button"
                onClick={exportJson}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-zinc-300 bg-[#0b0e15] border border-white/10 hover:bg-white/[0.04] rounded-md cursor-pointer"
              >
                <FileJson className="w-3.5 h-3.5" />
                JSON
              </button>
            </>
          )}
          {onViewAll && (
            <button
              type="button"
              onClick={onViewAll}
              className="text-xs font-medium text-[#7da8ff] hover:underline whitespace-nowrap cursor-pointer"
            >
              Open full timeline →
            </button>
          )}
        </div>
      </div>

      {!compact && (
        <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
          <div className="relative md:col-span-2">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter by actor, action, entity ref, or details..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#0b0e15] border border-white/10 rounded-lg"
            />
          </div>
          <select
            value={streamFilter}
            onChange={(e) => setStreamFilter(e.target.value as 'all' | 'SYSTEM' | 'VERITAS' | 'REGULUS')}
            aria-label="Filter by audit stream"
            className="px-2.5 py-1.5 text-xs bg-[#0b0e15] border border-white/10 rounded-lg"
          >
            <option value="all">All Streams</option>
            <option value="SYSTEM">System Events</option>
            <option value="VERITAS">VERITAS Cases</option>
            <option value="REGULUS">REGULUS Policies</option>
          </select>
          <div className="flex gap-2">
            <select
              value={moduleFilter}
              onChange={(e) => setModuleFilter(e.target.value)}
              aria-label="Filter by module"
              className="flex-1 min-w-0 px-2 py-1.5 text-xs bg-[#0b0e15] border border-white/10 rounded-lg"
            >
              <option value="all">All Modules</option>
              {availableModules.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as 'all' | SystemAuditCategory)}
              aria-label="Filter by category"
              className="flex-1 min-w-0 px-2 py-1.5 text-xs bg-[#0b0e15] border border-white/10 rounded-lg"
            >
              <option value="all">All Categories</option>
              <option value="document_upload">Uploads</option>
              <option value="data_modification">Modifications</option>
              <option value="ai_analysis">AI Analysis</option>
              <option value="approval_decision">Approvals</option>
              <option value="user_access">Access / RBAC</option>
              <option value="regulatory_update">Regulatory</option>
              <option value="backup_recovery">Backups</option>
            </select>
          </div>
        </div>
      )}

      <div className="bg-[#0b0e15] border border-white/10 rounded-xl divide-y divide-white/[0.09]">
        {filtered.map((event) => (
          <div
            key={event.id}
            className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-2 text-xs"
          >
            <div className="flex items-start gap-3 min-w-0 flex-1">
              <span
                className="mt-1.5 w-2 h-2 rounded-full shrink-0"
                style={{
                  backgroundColor:
                    event.stream === 'VERITAS'
                      ? '#eab308'
                      : event.stream === 'REGULUS'
                        ? '#3b82f6'
                        : '#e11d48',
                }}
              />
              <div className="min-w-0 space-y-0.5 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`px-1.5 py-0.5 text-[10px] font-mono uppercase rounded border ${streamTone(event.stream)}`}>
                    {event.module}
                  </span>
                  <span className="font-medium text-[#f5f5f2]">{event.actorName}</span>
                  <span className="text-zinc-500">({event.actorRole})</span>
                  <span className="text-zinc-500">·</span>
                  <span className="font-mono text-zinc-400">{event.action.replace(/_/g, ' ')}</span>
                </div>
                <div className={`text-zinc-400 ${compact ? 'truncate' : 'leading-relaxed'}`}>
                  {event.details}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-3 shrink-0 pl-5 sm:pl-0">
              <span className="font-mono text-zinc-500 tabular-nums whitespace-nowrap">
                {formatTimestamp(event.timestamp)}
              </span>
              {event.caseId && onInspectCase && (
                <button
                  type="button"
                  onClick={() => onInspectCase(event.caseId!)}
                  className="text-[#7da8ff] font-medium hover:underline cursor-pointer whitespace-nowrap"
                >
                  Inspect
                </button>
              )}
            </div>
          </div>
        ))}
        {filtered.length === 0 && (
          <div className="px-5 py-8 text-center text-xs text-zinc-400">
            No matching audit events found across System, VERITAS, or REGULUS streams.
          </div>
        )}
      </div>
    </section>
  );
}
