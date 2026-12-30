import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CalendarClock,
  Clock,
  FileSearch,
  FileText,
  History,
  Layers,
  Radar,
  Scale,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import type { DataOrigin, GlobalSearchResult, SeverityLevel } from '../types/aegis';
import { runGlobalSearch, type GlobalSearchData } from '../lib/globalSearch';

interface GlobalSearchModalProps {
  open: boolean;
  onClose: () => void;
  data: GlobalSearchData;
  activeOrgId: string;
  onSelectResult: (result: GlobalSearchResult) => void;
}

const RECENT_SEARCHES_KEY = 'aegis_recent_searches_v1';

const CATEGORY_OPTIONS: Array<{ value: GlobalSearchResult['category'] | 'all'; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'module', label: 'Modules' },
  { value: 'case', label: 'Cases' },
  { value: 'document', label: 'Documents' },
  { value: 'policy', label: 'Policies' },
  { value: 'regulatory_update', label: 'Reg Updates' },
  { value: 'research', label: 'Research' },
  { value: 'deadline', label: 'Deadlines' },
  { value: 'risk', label: 'Risks' },
  { value: 'audit', label: 'Audit' },
  { value: 'organisation', label: 'Organisations' },
];

function getCategoryIcon(cat: GlobalSearchResult['category']) {
  switch (cat) {
    case 'module':
      return Layers;
    case 'case':
      return Scale;
    case 'document':
      return FileText;
    case 'policy':
      return FileSearch;
    case 'regulatory_update':
      return Radar;
    case 'deadline':
      return CalendarClock;
    case 'risk':
      return ShieldAlert;
    case 'audit':
      return History;
    case 'organisation':
      return Building2;
    default:
      return AlertTriangle;
  }
}

function readRecentSearches(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_SEARCHES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string').slice(0, 5) : [];
  } catch {
    return [];
  }
}

export function GlobalSearchModal({
  open,
  onClose,
  data,
  activeOrgId,
  onSelectResult,
}: GlobalSearchModalProps) {
  const [queryText, setQueryText] = useState('');
  const [category, setCategory] = useState<GlobalSearchResult['category'] | 'all'>('all');
  const [origin, setOrigin] = useState<DataOrigin | 'all'>('all');
  const [severity, setSeverity] = useState<SeverityLevel | 'all'>('all');
  const [activeIndex, setActiveIndex] = useState(0);
  const [recentSearches, setRecentSearches] = useState<string[]>(() => readRecentSearches());
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 40);
    }
  }, [open]);

  const results = useMemo(() => {
    if (!open) return [];
    return runGlobalSearch(queryText, data, {
      category,
      origin,
      severity,
      orgId: activeOrgId,
    });
  }, [open, queryText, data, category, origin, severity, activeOrgId]);

  useEffect(() => {
    setActiveIndex(0);
  }, [queryText, category, origin, severity]);

  function commitRecentSearch(term: string) {
    const cleaned = term.trim();
    if (cleaned.length < 2) return;
    const next = [cleaned, ...recentSearches.filter((r) => r.toLowerCase() !== cleaned.toLowerCase())].slice(0, 5);
    setRecentSearches(next);
    try {
      localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage errors
    }
  }

  function handleSelect(item: GlobalSearchResult) {
    commitRecentSearch(queryText);
    onSelectResult(item);
    onClose();
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowDown' && results.length > 0) {
        e.preventDefault();
        setActiveIndex((prev) => (prev + 1) % results.length);
      } else if (e.key === 'ArrowUp' && results.length > 0) {
        e.preventDefault();
        setActiveIndex((prev) => (prev - 1 + results.length) % results.length);
      } else if (e.key === 'Enter' && results[activeIndex]) {
        e.preventDefault();
        commitRecentSearch(queryText);
        onSelectResult(results[activeIndex]);
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, results, activeIndex, onSelectResult, queryText]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-12 sm:pt-20 px-4 bg-black/75 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-[#0c0d12] border border-white/15 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[82vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 py-3 border-b border-white/10">
          <Search className="w-4 h-4 text-[#f0491f] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="Search all 12 modules, cases, docs, policies, updates, risks, deadlines & audit logs..."
            className="flex-1 bg-transparent text-sm text-white placeholder:text-zinc-500 focus:outline-none"
          />
          {queryText && (
            <button
              type="button"
              onClick={() => setQueryText('')}
              className="px-1.5 py-0.5 text-[10px] font-mono text-zinc-400 hover:text-white rounded bg-white/5 cursor-pointer"
            >
              Clear
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-zinc-400 hover:text-white rounded-md cursor-pointer"
            aria-label="Close global search"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Filter bar */}
        <div className="px-4 py-2.5 border-b border-white/10 bg-white/[0.02] flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1 flex-1 min-w-[200px]">
            {CATEGORY_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setCategory(opt.value)}
                className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                  category === opt.value
                    ? 'bg-[#e11d48] text-white'
                    : 'bg-white/5 text-zinc-400 hover:bg-white/10 hover:text-zinc-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <select
              value={origin}
              onChange={(e) => setOrigin(e.target.value as DataOrigin | 'all')}
              className="px-2 py-1 text-[11px] bg-zinc-900 border border-white/10 rounded-md text-zinc-200"
              aria-label="Filter by data origin"
            >
              <option value="all">All Origins</option>
              <option value="real">Real Only</option>
              <option value="demo">Demo Only</option>
            </select>
            <select
              value={severity}
              onChange={(e) => setSeverity(e.target.value as SeverityLevel | 'all')}
              className="px-2 py-1 text-[11px] bg-zinc-900 border border-white/10 rounded-md text-zinc-200"
              aria-label="Filter by severity"
            >
              <option value="all">All Severity</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          </div>
        </div>

        {/* Recent searches strip */}
        {!queryText && recentSearches.length > 0 && (
          <div className="px-4 py-2 border-b border-white/[0.06] flex flex-wrap items-center gap-1.5 text-[11px]">
            <Clock className="w-3 h-3 text-zinc-500 shrink-0" />
            <span className="text-zinc-500 mr-1">Recent:</span>
            {recentSearches.map((term) => (
              <button
                key={term}
                type="button"
                onClick={() => setQueryText(term)}
                className="px-2 py-0.5 rounded bg-white/5 hover:bg-white/10 text-zinc-300 font-mono text-[10px] cursor-pointer"
              >
                {term}
              </button>
            ))}
          </div>
        )}

        {/* Results */}
        <div className="overflow-y-auto flex-1 divide-y divide-white/[0.06]">
          {results.map((item, idx) => {
            const Icon = getCategoryIcon(item.category);
            const isHighlighted = idx === activeIndex;
            return (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => handleSelect(item)}
                className={`w-full text-left px-4 py-3 transition-colors flex items-start gap-3 cursor-pointer ${
                  isHighlighted
                    ? 'bg-[#e11d48]/12 border-l-2 border-[#e11d48]'
                    : 'hover:bg-white/[0.05] border-l-2 border-transparent'
                }`}
              >
                <div className="p-2 rounded-lg bg-white/5 border border-white/10 text-zinc-300 shrink-0 mt-0.5">
                  <Icon className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-white truncate">{item.title}</span>
                    <span className="px-1.5 py-0.5 text-[10px] font-mono uppercase rounded bg-white/5 text-zinc-400">
                      {item.category.replace(/_/g, ' ')}
                    </span>
                    {item.dataOrigin && (
                      <span
                        className={`px-1.5 py-0.5 text-[10px] font-mono uppercase rounded ${
                          item.dataOrigin === 'real'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        {item.dataOrigin}
                      </span>
                    )}
                    {item.severity === 'high' && (
                      <span className="px-1.5 py-0.5 text-[10px] font-mono uppercase rounded bg-red-500/15 text-red-300">
                        HIGH
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-zinc-400 mt-0.5">{item.subtitle}</div>
                  {item.snippet && (
                    <div className="text-[11px] text-zinc-500 mt-0.5 line-clamp-1">{item.snippet}</div>
                  )}
                </div>
                <ArrowRight className={`w-3.5 h-3.5 shrink-0 mt-2 ${isHighlighted ? 'text-[#ff8463]' : 'text-zinc-500'}`} />
              </button>
            );
          })}
          {results.length === 0 && (
            <div className="px-4 py-12 text-center text-xs text-zinc-500">
              No matching modules, records, documents, or audit events found. Try clearing filters or searching another keyword.
            </div>
          )}
        </div>

        <div className="px-4 py-2 border-t border-white/10 bg-white/[0.02] flex items-center justify-between text-[10px] font-mono text-zinc-500">
          <span>{results.length} results across 12 modules & audit streams</span>
          <span>↑↓ navigate · Enter open · Esc close</span>
        </div>
      </div>
    </div>
  );
}
