import { useMemo, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  CalendarClock,
  GitFork,
  Search,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import type {
  CaseDocument,
  ComplianceDeadline,
  Organisation,
  RegulatoryChangeRecord,
  RegulusPolicy,
  VeritasCase,
} from '../types/aegis';
import {
  buildComplianceKnowledgeGraph,
  computePredictiveRiskForecast,
  type GraphNodeKind,
  type KnowledgeGraphNode,
} from '../lib/intelligenceGraph';

interface IntelligenceInsightsPanelProps {
  organisations: Organisation[];
  cases: VeritasCase[];
  documentsByCase: Record<string, CaseDocument[]>;
  policies: RegulusPolicy[];
  deadlines: ComplianceDeadline[];
  regulatoryUpdates: RegulatoryChangeRecord[];
  realOnly: boolean;
  onInspectCase?: (caseId: string) => void;
  onOpenModule?: (slug: string) => void;
}

const NODE_STYLE: Record<GraphNodeKind, { fill: string; stroke: string; label: string; ring: number }> = {
  organisation: { fill: '#1d4fd6', stroke: '#93c5fd', label: 'Orgs', ring: 0 },
  case: { fill: '#dc2626', stroke: '#fca5a5', label: 'Cases', ring: 1 },
  policy: { fill: '#0284c7', stroke: '#7dd3fc', label: 'Policies', ring: 1 },
  deadline: { fill: '#f59e0b', stroke: '#fde68a', label: 'Deadlines', ring: 2 },
  update: { fill: '#8b5cf6', stroke: '#ddd6fe', label: 'Updates', ring: 2 },
  document: { fill: '#10b981', stroke: '#6ee7b7', label: 'Evidence', ring: 2 },
  risk: { fill: '#e11d48', stroke: '#fda4af', label: 'Risks', ring: 2 },
};

const ALL_KINDS: GraphNodeKind[] = [
  'organisation',
  'case',
  'policy',
  'deadline',
  'update',
  'document',
  'risk',
];

export function IntelligenceInsightsPanel({
  organisations,
  cases,
  documentsByCase,
  policies,
  deadlines,
  regulatoryUpdates,
  realOnly,
  onInspectCase,
  onOpenModule,
}: IntelligenceInsightsPanelProps) {
  const [activeKindFilter, setActiveKindFilter] = useState<GraphNodeKind | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const graph = useMemo(
    () =>
      buildComplianceKnowledgeGraph({
        organisations,
        cases,
        documentsByCase,
        policies,
        deadlines,
        regulatoryUpdates,
        realOnly,
        maxNodes: 36,
      }),
    [cases, deadlines, documentsByCase, organisations, policies, realOnly, regulatoryUpdates]
  );

  const forecast = useMemo(
    () =>
      computePredictiveRiskForecast({
        cases,
        policies,
        documentsByCase,
        deadlines,
        realOnly,
      }),
    [cases, deadlines, documentsByCase, policies, realOnly]
  );

  // Deterministic concentric SVG layout centered at (420, 220)
  const positioned = useMemo(() => {
    const cx = 420;
    const cy = 220;
    const rings: [KnowledgeGraphNode[], KnowledgeGraphNode[], KnowledgeGraphNode[]] = [[], [], []];
    for (const node of graph.nodes) {
      rings[NODE_STYLE[node.kind].ring].push(node);
    }
    const coords = new Map<string, { x: number; y: number }>();

    // Ring 0: organisations near center
    const r0 = rings[0];
    if (r0.length === 1) {
      coords.set(r0[0].id, { x: cx, y: cy });
    } else {
      r0.forEach((n, idx) => {
        const angle = (Math.PI * 2 * idx) / Math.max(1, r0.length) - Math.PI / 2;
        coords.set(n.id, { x: cx + Math.cos(angle) * 58, y: cy + Math.sin(angle) * 44 });
      });
    }

    // Ring 1: cases & policies
    const r1 = rings[1];
    r1.forEach((n, idx) => {
      const angle = (Math.PI * 2 * idx) / Math.max(1, r1.length) - Math.PI / 2;
      coords.set(n.id, { x: cx + Math.cos(angle) * 165, y: cy + Math.sin(angle) * 112 });
    });

    // Ring 2: deadlines, updates, evidence, risks
    const r2 = rings[2];
    r2.forEach((n, idx) => {
      const angle = (Math.PI * 2 * idx) / Math.max(1, r2.length) - Math.PI / 3;
      coords.set(n.id, { x: cx + Math.cos(angle) * 320, y: cy + Math.sin(angle) * 178 });
    });

    return coords;
  }, [graph.nodes]);

  const queryLower = searchQuery.trim().toLowerCase();
  const visibleNodeSet = useMemo(() => {
    const set = new Set<string>();
    for (const n of graph.nodes) {
      const kindMatch = activeKindFilter === 'all' || n.kind === activeKindFilter;
      const searchMatch =
        !queryLower ||
        n.label.toLowerCase().includes(queryLower) ||
        n.subtitle.toLowerCase().includes(queryLower) ||
        n.kind.toLowerCase().includes(queryLower);
      if (kindMatch && searchMatch) set.add(n.id);
    }
    return set;
  }, [activeKindFilter, graph.nodes, queryLower]);

  const selectedNode = useMemo(
    () => graph.nodes.find((n) => n.id === selectedNodeId) ?? graph.nodes[0] ?? null,
    [graph.nodes, selectedNodeId]
  );

  const selectedEdges = useMemo(() => {
    if (!selectedNode) return [];
    return graph.edges.filter((e) => e.source === selectedNode.id || e.target === selectedNode.id);
  }, [graph.edges, selectedNode]);

  return (
    <div className="space-y-6">
      {/* Predictive Risk Intelligence (30 / 60 / 90-Day Deterministic Horizon) */}
      <section className="relative overflow-hidden rounded-2xl border border-white/10 bg-[#0b0e15]/90 p-5 sm:p-6 space-y-5">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -left-24 w-64 h-64 rounded-full opacity-20 blur-3xl"
          style={{ background: 'radial-gradient(circle, #dc2626 0%, transparent 70%)' }}
        />
        <div className="relative flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <TrendingUp className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-base font-semibold text-[#f5f5f2]">
                Predictive Risk Intelligence (30 / 60 / 90-Day Horizon)
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Deterministic early-warning forecast computed from live expiry dates, open filing deadlines, and scheduled policy reviews.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3 text-xs font-mono tabular-nums shrink-0">
            <span className={forecast.currentOverdueCount > 0 ? 'text-red-300 font-semibold' : 'text-emerald-300'}>
              {forecast.currentOverdueCount} overdue
            </span>
            <span className="text-zinc-600">·</span>
            <span className="text-[#93c5fd]">{forecast.upcoming90DayCount} upcoming ≤90d</span>
          </div>
        </div>

        <div className="relative grid grid-cols-1 md:grid-cols-3 gap-4">
          {forecast.buckets.map((bucket) => {
            const accent =
              bucket.riskIndex >= 60
                ? 'from-red-600 to-rose-500'
                : bucket.riskIndex >= 30
                  ? 'from-amber-500 to-orange-500'
                  : 'from-[#1d4fd6] to-sky-400';
            const textTone =
              bucket.riskIndex >= 60
                ? 'text-red-300'
                : bucket.riskIndex >= 30
                  ? 'text-amber-300'
                  : 'text-[#93c5fd]';

            return (
              <div
                key={bucket.horizonDays}
                className="rounded-xl border border-white/10 bg-[#07090f]/90 p-4 space-y-3"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-mono uppercase tracking-wider text-zinc-400">
                    {bucket.label}
                  </span>
                  <span className={`font-mono font-semibold tabular-nums ${textTone}`}>
                    Index {bucket.riskIndex}/100
                  </span>
                </div>
                <div className="w-full h-2.5 rounded-full bg-white/[0.06] overflow-hidden">
                  <div
                    className={`h-full rounded-full bg-gradient-to-r ${accent} transition-all duration-500`}
                    style={{ width: `${Math.max(bucket.riskIndex, bucket.projectedTriggerCount > 0 ? 6 : 0)}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-xs font-mono tabular-nums text-zinc-300">
                  <span>{bucket.projectedTriggerCount} triggers</span>
                  <span className="text-red-300">{bucket.highSeverityCount} high</span>
                  <span className="text-zinc-400">−{bucket.estimatedScorePenalty} pts est.</span>
                </div>
              </div>
            );
          })}
        </div>

        {forecast.triggers.length > 0 ? (
          <div className="relative border border-white/10 rounded-xl divide-y divide-white/[0.08] max-h-60 overflow-y-auto bg-[#07090f]/75">
            {forecast.triggers.slice(0, 12).map((t) => (
              <div
                key={t.id}
                className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs hover:bg-white/[0.03]"
              >
                <div className="min-w-0 flex items-start gap-2.5">
                  <CalendarClock
                    className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                      t.severity === 'high' ? 'text-red-400' : t.severity === 'medium' ? 'text-amber-400' : 'text-[#7da8ff]'
                    }`}
                  />
                  <div className="min-w-0">
                    <div className="font-medium text-[#f5f5f2] truncate">
                      <span className="font-mono text-[10px] uppercase text-zinc-500 mr-2">{t.source}</span>
                      {t.title}
                    </div>
                    <div className="text-[11px] text-zinc-400 mt-0.5">{t.detail}</div>
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0 pl-6 sm:pl-0 font-mono tabular-nums">
                  <span className="text-zinc-400">{t.dueDate}</span>
                  <span className="text-red-300 font-semibold">−{t.penaltyImpactPts} pts</span>
                  {(t.source === 'VERITAS' || t.source === 'EVIDENCE') && t.entityId && onInspectCase && (
                    <button
                      type="button"
                      onClick={() => onInspectCase(t.entityId!)}
                      className="text-[#7da8ff] hover:text-white cursor-pointer"
                    >
                      Inspect
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="relative py-5 text-center text-xs text-zinc-400 border border-dashed border-white/12 rounded-xl">
            No upcoming expiry, filing deadline, or policy review triggers within 90 days for this scope.
          </div>
        )}

        <p className="relative text-[11px] font-mono text-zinc-500">{forecast.methodologyNote}</p>
      </section>

      {/* Interactive Compliance Knowledge Graph */}
      <section className="relative overflow-hidden rounded-2xl border border-white/10 bg-[#0b0e15]/90 p-5 sm:p-6 space-y-4">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 -right-24 w-72 h-72 rounded-full opacity-20 blur-3xl"
          style={{ background: 'radial-gradient(circle, #1d4fd6 0%, transparent 70%)' }}
        />

        <div className="relative flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <GitFork className="w-5 h-5 text-[#7da8ff] shrink-0 mt-0.5" />
            <div>
              <h2 className="text-base font-semibold text-[#f5f5f2]">
                Compliance Knowledge Graph
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Live entity-relationship map linking organisations, cases, evidence, policies, deadlines, regulatory updates, and derived risks ({graph.nodes.length} nodes · {graph.edges.length} links).
              </p>
            </div>
          </div>

          <div className="relative w-full lg:w-64">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter graph nodes..."
              className="w-full h-9 pl-8 pr-3 rounded-lg bg-[#07090f] border border-white/12 text-xs text-[#f5f5f2] placeholder:text-zinc-500 focus:outline-none focus:border-[#1d4fd6]"
            />
          </div>
        </div>

        {/* Category Filter Strip */}
        <div className="relative flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveKindFilter('all')}
            className={`px-3 py-1 rounded-full text-[11px] font-medium cursor-pointer transition-colors ${
              activeKindFilter === 'all'
                ? 'bg-[#1d4fd6] text-white border border-white/20'
                : 'bg-white/[0.04] text-zinc-400 border border-white/10 hover:text-white'
            }`}
          >
            All ({graph.nodes.length})
          </button>
          {ALL_KINDS.map((kind) => (
            <button
              key={kind}
              type="button"
              onClick={() => setActiveKindFilter(kind)}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-medium cursor-pointer transition-colors ${
                activeKindFilter === kind
                  ? 'bg-white/14 text-white border border-white/30'
                  : 'bg-white/[0.03] text-zinc-400 border border-white/10 hover:text-white'
              }`}
            >
              <span
                className="w-2 h-2 rounded-full"
                style={{ backgroundColor: NODE_STYLE[kind].fill }}
              />
              {NODE_STYLE[kind].label} ({graph.countsByKind[kind]})
            </button>
          ))}
        </div>

        <div className="relative grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
          <div className="xl:col-span-8 rounded-xl border border-white/10 bg-[#05070c] overflow-hidden min-h-[360px] flex items-center justify-center">
            {graph.nodes.length === 0 ? (
              <div className="text-center px-6 py-12 space-y-2">
                <Activity className="w-6 h-6 text-zinc-600 mx-auto" />
                <p className="text-xs text-zinc-400">
                  No records available in this scope. Switch to <strong>Include Demo</strong> or add real cases/organisations to populate the graph.
                </p>
              </div>
            ) : (
              <svg
                viewBox="0 0 840 440"
                className="w-full h-auto block"
                role="img"
                aria-label="Compliance Knowledge Graph"
              >
                <defs>
                  <radialGradient id="kgCenterGlow" cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stopColor="rgba(29,79,214,0.22)" />
                    <stop offset="55%" stopColor="rgba(220,38,38,0.08)" />
                    <stop offset="100%" stopColor="rgba(5,7,12,0)" />
                  </radialGradient>
                </defs>
                <rect x="0" y="0" width="840" height="440" fill="url(#kgCenterGlow)" />
                <ellipse cx="420" cy="220" rx="165" ry="112" fill="none" stroke="rgba(255,255,255,0.07)" strokeDasharray="4 6" />
                <ellipse cx="420" cy="220" rx="320" ry="178" fill="none" stroke="rgba(255,255,255,0.05)" strokeDasharray="3 8" />

                {/* Edges */}
                {graph.edges.map((edge) => {
                  const s = positioned.get(edge.source);
                  const t = positioned.get(edge.target);
                  if (!s || !t) return null;
                  const active =
                    selectedNode &&
                    (edge.source === selectedNode.id || edge.target === selectedNode.id);
                  const visible = visibleNodeSet.has(edge.source) || visibleNodeSet.has(edge.target);
                  return (
                    <line
                      key={edge.id}
                      x1={s.x}
                      y1={s.y}
                      x2={t.x}
                      y2={t.y}
                      stroke={active ? '#93c5fd' : edge.kind === 'triggers_risk' ? '#dc2626' : 'rgba(255,255,255,0.16)'}
                      strokeWidth={active ? 2 : 1}
                      strokeOpacity={!visible ? 0.1 : active ? 0.95 : 0.45}
                    />
                  );
                })}

                {/* Nodes */}
                {graph.nodes.map((node) => {
                  const pt = positioned.get(node.id);
                  if (!pt) return null;
                  const style = NODE_STYLE[node.kind];
                  const isSelected = selectedNode?.id === node.id;
                  const isDimmed = !visibleNodeSet.has(node.id);
                  const radius = node.kind === 'organisation' ? 16 : node.kind === 'case' || node.kind === 'policy' ? 12 : 9.5;
                  return (
                    <g
                      key={node.id}
                      transform={`translate(${pt.x}, ${pt.y})`}
                      opacity={isDimmed ? 0.22 : 1}
                      className="cursor-pointer"
                      onClick={() => setSelectedNodeId(node.id)}
                    >
                      {isSelected && (
                        <circle
                          r={radius + 7}
                          fill="none"
                          stroke={style.stroke}
                          strokeWidth="1.8"
                          strokeOpacity="0.9"
                        />
                      )}
                      <circle
                        r={radius}
                        fill={style.fill}
                        stroke={style.stroke}
                        strokeWidth={isSelected ? 2 : 1.2}
                      />
                      <text
                        y={radius + 13}
                        textAnchor="middle"
                        fill={isSelected ? '#ffffff' : '#cbd5e1'}
                        fontSize="10"
                        fontFamily="IBM Plex Mono, monospace"
                      >
                        {node.label.length > 16 ? `${node.label.slice(0, 15)}…` : node.label}
                      </text>
                    </g>
                  );
                })}
              </svg>
            )}
          </div>

          {/* Node Inspector Side Panel */}
          <div className="xl:col-span-4 rounded-xl border border-white/10 bg-[#07090f]/90 p-4 flex flex-col justify-between gap-4">
            {selectedNode ? (
              <>
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-full border border-white/15"
                      style={{ color: NODE_STYLE[selectedNode.kind].stroke }}
                    >
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: NODE_STYLE[selectedNode.kind].fill }}
                      />
                      {selectedNode.kind}
                    </span>
                    <span
                      className={`font-mono text-[10px] uppercase ${
                        selectedNode.dataOrigin === 'real' ? 'text-[#7da8ff]' : 'text-amber-300'
                      }`}
                    >
                      {selectedNode.dataOrigin}
                    </span>
                  </div>

                  <div>
                    <h3 className="text-sm font-semibold text-[#f5f5f2]">{selectedNode.label}</h3>
                    <p className="text-xs text-zinc-400 mt-0.5">{selectedNode.subtitle}</p>
                  </div>

                  <div className="space-y-1.5 pt-2 border-t border-white/[0.08]">
                    {selectedNode.meta.map((line) => (
                      <div key={line} className="text-xs text-zinc-300 font-mono">
                        {line}
                      </div>
                    ))}
                  </div>

                  <div className="pt-2 border-t border-white/[0.08] space-y-1.5">
                    <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-500">
                      Connected Relationships ({selectedEdges.length})
                    </div>
                    {selectedEdges.length === 0 ? (
                      <div className="text-xs text-zinc-500">No direct cross-module links yet.</div>
                    ) : (
                      <div className="space-y-1 max-h-32 overflow-y-auto pr-1">
                        {selectedEdges.slice(0, 8).map((e) => {
                          const otherId = e.source === selectedNode.id ? e.target : e.source;
                          const other = graph.nodes.find((n) => n.id === otherId);
                          if (!other) return null;
                          return (
                            <button
                              key={e.id}
                              type="button"
                              onClick={() => setSelectedNodeId(other.id)}
                              className="w-full text-left px-2.5 py-1.5 rounded-lg bg-white/[0.03] hover:bg-white/[0.08] text-xs flex items-center justify-between gap-2 cursor-pointer"
                            >
                              <span className="truncate text-zinc-200">{other.label}</span>
                              <span className="font-mono text-[10px] text-zinc-500 shrink-0">
                                {e.label}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-white/[0.08]">
                  {(selectedNode.kind === 'case' || selectedNode.kind === 'document') && onInspectCase && (
                    <button
                      type="button"
                      onClick={() => onInspectCase(selectedNode.entityId)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#dc2626] hover:bg-[#ef4444] text-white text-xs font-medium cursor-pointer"
                    >
                      Inspect Case
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {onOpenModule && (
                    <button
                      type="button"
                      onClick={() => onOpenModule(selectedNode.module)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1d4fd6] hover:bg-[#255be8] text-white text-xs font-medium cursor-pointer"
                    >
                      Open {selectedNode.module.toUpperCase()}
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </>
            ) : (
              <div className="flex flex-col items-center justify-center h-full text-center gap-2 py-8">
                <ShieldAlert className="w-5 h-5 text-zinc-600" />
                <p className="text-xs text-zinc-400">Select a node in the graph to inspect connected compliance relationships.</p>
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
