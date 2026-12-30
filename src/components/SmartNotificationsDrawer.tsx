import { useState } from 'react';
import {
  Bell,
  CalendarClock,
  CheckCheck,
  Radar,
  ShieldAlert,
  UserCheck,
  X,
} from 'lucide-react';
import type { NotificationCategory, SmartNotification } from '../types/aegis';

interface SmartNotificationsDrawerProps {
  open: boolean;
  onClose: () => void;
  notifications: SmartNotification[];
  dismissedIds: Set<string>;
  onDismiss: (id: string) => void;
  onMarkAllRead: () => void;
  onResetDismissed: () => void;
  onNavigate: (targetModule: string, entityId?: string) => void;
}

const CAT_FILTERS: Array<{ value: NotificationCategory | 'all'; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'deadline_overdue', label: 'Overdue' },
  { value: 'pending_approval', label: 'Approvals' },
  { value: 'high_risk', label: 'High Risk' },
  { value: 'deadline_upcoming', label: 'Upcoming' },
  { value: 'regulatory_change', label: 'Regulatory' },
];

function getNotifIcon(category: NotificationCategory) {
  switch (category) {
    case 'deadline_overdue':
    case 'deadline_upcoming':
      return CalendarClock;
    case 'pending_approval':
      return UserCheck;
    case 'regulatory_change':
      return Radar;
    default:
      return ShieldAlert;
  }
}

export function SmartNotificationsDrawer({
  open,
  onClose,
  notifications,
  dismissedIds,
  onDismiss,
  onMarkAllRead,
  onResetDismissed,
  onNavigate,
}: SmartNotificationsDrawerProps) {
  const [filter, setFilter] = useState<NotificationCategory | 'all'>('all');
  const [originFilter, setOriginFilter] = useState<'all' | 'real' | 'demo'>('all');

  if (!open) return null;

  const active = notifications.filter((n) => !dismissedIds.has(n.id));
  const realCount = active.filter((n) => n.dataOrigin === 'real').length;
  const demoCount = active.filter((n) => n.dataOrigin === 'demo').length;
  const filtered = active.filter((n) => {
    if (filter !== 'all' && n.category !== filter) return false;
    if (originFilter !== 'all' && n.dataOrigin !== originFilter) return false;
    return true;
  });

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-sm" onClick={onClose}>
      <aside
        className="w-full max-w-md bg-[#0c0d12] border-l border-white/15 h-full flex flex-col shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3.5 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-sky-400" />
            <h2 className="text-sm font-semibold text-white">Smart Notifications</h2>
            <span className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-sky-500/20 text-sky-300">
              {active.length}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {active.length > 0 && (
              <button
                type="button"
                onClick={onMarkAllRead}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-zinc-300 hover:text-white bg-white/5 hover:bg-white/10 rounded-md cursor-pointer"
                title="Hide all alerts locally in this browser (does not resolve underlying records)"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                Hide all locally
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1 text-zinc-400 hover:text-white rounded-md cursor-pointer"
              aria-label="Close notifications"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="px-4 py-2 border-b border-white/10 space-y-2 bg-white/[0.02]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              {([
                { value: 'all', label: `All (${active.length})` },
                { value: 'real', label: `Real (${realCount})` },
                { value: 'demo', label: `Demo (${demoCount})` },
              ] as const).map((o) => (
                <button
                  key={o.value}
                  type="button"
                  onClick={() => setOriginFilter(o.value)}
                  className={`px-2 py-0.5 text-[10px] font-mono uppercase rounded transition-colors cursor-pointer ${
                    originFilter === o.value
                      ? o.value === 'real'
                        ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-500/40'
                        : o.value === 'demo'
                          ? 'bg-amber-500/25 text-amber-200 border border-amber-500/40'
                          : 'bg-sky-500/25 text-sky-200 border border-sky-500/40'
                      : 'bg-white/5 text-zinc-400 border border-transparent hover:text-zinc-200'
                  }`}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {CAT_FILTERS.map((f) => (
              <button
                key={f.value}
                type="button"
                onClick={() => setFilter(f.value)}
                className={`px-2 py-1 text-[11px] rounded-md transition-colors cursor-pointer ${
                  filter === f.value
                    ? 'bg-white text-zinc-950 font-medium'
                    : 'bg-white/5 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-white/[0.06]">
          {filtered.map((n) => {
            const Icon = getNotifIcon(n.category);
            return (
              <div key={n.id} className="p-4 space-y-2 hover:bg-white/[0.03] transition-colors">
                <div className="flex items-start gap-2.5">
                  <div
                    className={`p-1.5 rounded-lg border shrink-0 mt-0.5 ${
                      n.severity === 'high'
                        ? 'bg-red-500/15 border-red-500/30 text-red-300'
                        : 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-semibold text-white leading-snug">{n.title}</span>
                      <button
                        type="button"
                        onClick={() => onDismiss(n.id)}
                        className="text-zinc-500 hover:text-zinc-200 shrink-0 cursor-pointer"
                        title="Hide locally (does not resolve source record)"
                        aria-label="Hide alert locally"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <p className="text-[11px] text-zinc-400 leading-relaxed">{n.message}</p>
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                      {n.sourceModule && (
                        <span className="px-1.5 py-0.5 rounded bg-white/5 text-zinc-300">
                          {n.sourceModule}
                        </span>
                      )}
                      {n.evaluationDate && (
                        <span className="text-zinc-500">Eval UTC: {n.evaluationDate}</span>
                      )}
                      {n.humanActionRequired && (
                        <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300">
                          Human verification required
                        </span>
                      )}
                    </div>
                    <div className="flex items-center justify-between pt-0.5">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`text-[10px] font-mono uppercase px-1.5 py-0.5 rounded ${
                            n.dataOrigin === 'real'
                              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                              : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                          }`}
                        >
                          {n.dataOrigin === 'real' ? 'REAL RECORD' : 'DEMO FIXTURE'}
                        </span>
                        <span className="text-[10px] font-mono text-zinc-500">
                          {n.severity.toUpperCase()}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onNavigate(n.targetModule, n.targetEntityId);
                          onClose();
                        }}
                        className="text-[11px] font-medium text-sky-400 hover:text-sky-300 cursor-pointer"
                      >
                        {n.actionLabel} →
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
          {filtered.length === 0 && (
            <div className="px-6 py-14 text-center space-y-2">
              <p className="text-xs text-zinc-400">No active notifications match these filters.</p>
              {dismissedIds.size > 0 && (
                <button
                  type="button"
                  onClick={onResetDismissed}
                  className="text-[11px] text-sky-400 hover:underline cursor-pointer"
                >
                  Restore {dismissedIds.size} hidden alert{dismissedIds.size === 1 ? '' : 's'}
                </button>
              )}
            </div>
          )}
        </div>

        <div className="px-4 py-2.5 border-t border-white/10 bg-white/[0.02] text-[10px] text-zinc-500">
          Generated live from CHRONOS deadlines, VERITAS review gates, REGULUS policies/updates, and SENTINEL risks. Resolved alerts clear automatically only after verified completion at the source — hiding locally never alters compliance records.
        </div>
      </aside>
    </div>
  );
}
