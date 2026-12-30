import {
  CheckCircle2,
  Clock,
  Eye,
  XCircle,
  AlertTriangle,
  ShieldCheck,
  HelpCircle,
} from 'lucide-react';
import type { RegulusStatus, ValidityStatus, VeritasStatus } from '../types/aegis';

export function VeritasStatusLabel({ status }: { status: VeritasStatus }) {
  if (status === 'Pending') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300 whitespace-nowrap">
        <Clock className="w-3.5 h-3.5 shrink-0" />
        Pending
      </span>
    );
  }
  if (status === 'Under Review') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-300 whitespace-nowrap">
        <Eye className="w-3.5 h-3.5 shrink-0" />
        Under Review
      </span>
    );
  }
  if (status === 'Needs More Evidence') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-violet-300 whitespace-nowrap">
        <HelpCircle className="w-3.5 h-3.5 shrink-0" />
        Needs More Evidence
      </span>
    );
  }
  if (status === 'Resolved') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-300 whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        Resolved
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-300 whitespace-nowrap">
      <XCircle className="w-3.5 h-3.5 shrink-0" />
      Rejected
    </span>
  );
}

export function ValidityLabel({ status, daysDelta }: { status: ValidityStatus; daysDelta: number }) {
  if (status === 'expired') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-300 whitespace-nowrap">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        Expired ({Math.abs(daysDelta)}d ago)
      </span>
    );
  }
  if (status === 'missing_expiry') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-300 whitespace-nowrap">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        Missing expiry
      </span>
    );
  }
  if (status === 'valid') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-300 whitespace-nowrap">
        <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
        Valid ({daysDelta}d left)
      </span>
    );
  }
  return <span className="text-xs text-zinc-400 whitespace-nowrap">Not applicable</span>;
}

export function RegulusStatusLabel({ status }: { status: RegulusStatus }) {
  if (status === 'Compliant') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-300 whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        Compliant
      </span>
    );
  }
  if (status === 'Attention Needed') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300 whitespace-nowrap">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        Attention Needed
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-300 whitespace-nowrap">
      <Eye className="w-3.5 h-3.5 shrink-0" />
      Under Review
    </span>
  );
}
