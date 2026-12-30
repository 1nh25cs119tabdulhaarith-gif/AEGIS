import { useState } from 'react';
import { ArrowRight, Building2, Loader2, Pencil, Sparkles, X } from 'lucide-react';
import type { User } from 'firebase/auth';
import { INDIAN_STATES, type Organisation } from '../types/aegis';
import { extractGenesisProfileViaServer } from '../lib/aegisApi';
import { VoiceCaptureControl } from './VoiceCaptureControl';
import type { ModuleSlug } from '../lib/modules';

interface OrganisationInput {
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
}

interface GenesisViewProps {
  user: User | null;
  organisations: Organisation[];
  onCreateOrganisation: (input: OrganisationInput) => Promise<void>;
  onUpdateOrganisation?: (orgId: string, input: OrganisationInput) => Promise<void>;
  onOpenModule: (slug: ModuleSlug) => void;
  onRequireAuth: () => void;
}

export function GenesisView({
  user,
  organisations,
  onCreateOrganisation,
  onUpdateOrganisation,
  onOpenModule,
  onRequireAuth,
}: GenesisViewProps) {
  const [voiceLang, setVoiceLang] = useState('en-IN');
  const [freeText, setFreeText] = useState('');
  const [extracting, setExtracting] = useState(false);

  const [editingOrgId, setEditingOrgId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [state, setState] = useState('Karnataka');
  const [jurisdiction, setJurisdiction] = useState('India (Karnataka)');
  const [industry, setIndustry] = useState('Commercial Real Estate / Retail');
  const [entityType, setEntityType] = useState('private_limited');
  const [turnover, setTurnover] = useState('');
  const [employees, setEmployees] = useState('');
  const [exportsGoods, setExportsGoods] = useState(false);
  const [handlesFood, setHandlesFood] = useState(false);
  const [hasPhysicalPremises, setHasPhysicalPremises] = useState(true);
  const [missingFields, setMissingFields] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  function clearForm() {
    setEditingOrgId(null);
    setName('');
    setState('Karnataka');
    setJurisdiction('India (Karnataka)');
    setIndustry('Commercial Real Estate / Retail');
    setEntityType('private_limited');
    setTurnover('');
    setEmployees('');
    setExportsGoods(false);
    setHandlesFood(false);
    setHasPhysicalPremises(true);
    setMissingFields([]);
  }

  function loadOrgForEdit(org: Organisation) {
    setEditingOrgId(org.id);
    setName(org.name || '');
    const orgState =
      org.state && INDIAN_STATES.includes(org.state as (typeof INDIAN_STATES)[number])
        ? org.state
        : 'Karnataka';
    setState(orgState);
    setJurisdiction(org.jurisdiction || `India (${orgState})`);
    setIndustry(org.industry || 'General');
    setEntityType(org.entityType || 'private_limited');
    setTurnover(typeof org.annualTurnoverInr === 'number' ? String(org.annualTurnoverInr) : '');
    setEmployees(typeof org.employeeCount === 'number' ? String(org.employeeCount) : '');
    setExportsGoods(Boolean(org.exportsGoods));
    setHandlesFood(Boolean(org.handlesFood));
    setHasPhysicalPremises(org.hasPhysicalPremises ?? true);
    setMissingFields([]);
    setError('');
    setSuccess(`Editing saved workspace "${org.name}".`);
  }

  async function handleExtract() {
    setError('');
    setSuccess('');
    if (freeText.trim().length < 10) {
      setError('Describe the business with at least 10 characters (or record via voice).');
      return;
    }
    setExtracting(true);
    try {
      const res = await extractGenesisProfileViaServer({
        text: freeText,
        languageCode: voiceLang,
      });
      if (res.name) setName(res.name);
      if (res.state) setState(res.state);
      if (res.jurisdiction) setJurisdiction(res.jurisdiction);
      if (res.industry) setIndustry(res.industry);
      if (res.entityType) setEntityType(res.entityType);
      if (res.annualTurnoverInr !== null) setTurnover(String(res.annualTurnoverInr));
      if (res.employeeCount !== null) setEmployees(String(res.employeeCount));
      if (res.exportsGoods !== null) setExportsGoods(res.exportsGoods);
      if (res.handlesFood !== null) setHandlesFood(res.handlesFood);
      if (res.hasPhysicalPremises !== null) setHasPhysicalPremises(res.hasPhysicalPremises);
      setMissingFields(res.missingFields || []);
      setSuccess(
        res.missingFields.length > 0
          ? `Extracted profile. Please verify unstated fields: ${res.missingFields.join(', ')}.`
          : 'All primary business profile fields extracted.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'GENESIS extraction failed.');
    } finally {
      setExtracting(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    setError('');
    setSuccess('');
    if (name.trim().length < 2) {
      setError('Organisation name must be at least 2 characters.');
      return;
    }
    const payload: OrganisationInput = {
      name: name.trim(),
      state,
      jurisdiction: jurisdiction.trim(),
      industry: industry.trim(),
      entityType: entityType.trim() || undefined,
      annualTurnoverInr: turnover.trim() ? Number(turnover) : undefined,
      employeeCount: employees.trim() ? Math.floor(Number(employees)) : undefined,
      exportsGoods,
      handlesFood,
      hasPhysicalPremises,
    };
    setSaving(true);
    try {
      if (editingOrgId && onUpdateOrganisation) {
        await onUpdateOrganisation(editingOrgId, payload);
        setSuccess(`Updated workspace "${payload.name}" in Firestore.`);
      } else {
        await onCreateOrganisation(payload);
        setSuccess('Business profile saved to Firestore. Open ORACLE to evaluate statutory registrations.');
      }
      setMissingFields([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save business profile.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="border-b border-white/10 pb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-[#f5f5f2]">
          GENESIS Business Onboarding
        </h1>
        <p className="mt-1 text-sm text-zinc-400 max-w-2xl">
          Capture structured Indian business context through multilingual voice, free text, or guided form fields. Saved profiles persist in Firestore and feed directly into ORACLE eligibility rules, ATLAS comparisons, and SCRIBE drafts.
        </p>
      </div>

      {error && (
        <div className="px-4 py-3 text-xs text-red-200 bg-red-500/12 border border-red-500/35 rounded-lg">
          {error}
        </div>
      )}
      {success && (
        <div className="px-4 py-3 text-xs text-emerald-200 bg-emerald-500/12 border border-emerald-500/35 rounded-lg flex flex-wrap items-center justify-between gap-2">
          <span>{success}</span>
          <button
            type="button"
            onClick={() => onOpenModule('oracle')}
            className="inline-flex items-center gap-1 font-semibold underline cursor-pointer"
          >
            Open ORACLE
            <ArrowRight className="w-3 h-3" />
          </button>
        </div>
      )}

      <section className="bg-[#0b0e15] border border-white/10 rounded-xl p-5 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-[#f5f5f2]">1. Voice or Free-Text Capture</h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Speak in English or an Indian language, or paste a short business description. Unstated facts are never guessed.
          </p>
        </div>
        <VoiceCaptureControl
          languageCode={voiceLang}
          onLanguageChange={setVoiceLang}
          onTranscript={(t) => setFreeText((prev) => (prev.trim() ? `${prev.trim()} ${t}` : t))}
        />
        <textarea
          rows={3}
          value={freeText}
          onChange={(e) => setFreeText(e.target.value)}
          placeholder="e.g., Horizon Foods Pvt Ltd operates in Bengaluru, Karnataka with 24 employees, ₹65 lakh annual turnover, and a leased kitchen handling packaged snacks."
          className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
        />
        <button
          type="button"
          disabled={extracting}
          onClick={() => void handleExtract()}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-[#050507] bg-[#f5f5f2] hover:bg-white/[0.08] rounded-lg disabled:opacity-50 cursor-pointer"
        >
          {extracting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
          {extracting ? 'Extracting...' : 'Extract Structured Fields'}
        </button>
      </section>

      <form onSubmit={(e) => void handleSave(e)} className="bg-[#0b0e15] border border-white/10 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-[#f5f5f2]">
            {editingOrgId ? '2. Edit Saved Business Profile' : '2. Guided Business Profile'}
          </h2>
          {editingOrgId && (
            <button
              type="button"
              onClick={clearForm}
              className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              Switch to New Profile
            </button>
          )}
        </div>

        {missingFields.length > 0 && (
          <div className="px-3 py-2 text-xs text-amber-100 bg-amber-500/12 border border-amber-500/35 rounded-lg">
            Unstated fields to review before saving: <strong>{missingFields.join(', ')}</strong>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <label className="block space-y-1 text-xs font-medium text-zinc-300">
            <span>Legal Entity Name</span>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Horizon Foods Pvt Ltd"
              className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
            />
          </label>
          <label className="block space-y-1 text-xs font-medium text-zinc-300">
            <span>Registered State</span>
            <select
              value={state}
              onChange={(e) => {
                setState(e.target.value);
                setJurisdiction(`India (${e.target.value})`);
              }}
              className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
            >
              {INDIAN_STATES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </label>
          <label className="block space-y-1 text-xs font-medium text-zinc-300">
            <span>Entity Structure</span>
            <select
              value={entityType}
              onChange={(e) => setEntityType(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
            >
              <option value="proprietorship">Proprietorship</option>
              <option value="partnership">Partnership</option>
              <option value="llp">LLP</option>
              <option value="private_limited">Private Limited</option>
              <option value="public_limited">Public Limited</option>
              <option value="opc">One Person Company</option>
              <option value="trust_ngo">Trust / NGO</option>
            </select>
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <label className="block space-y-1 text-xs font-medium text-zinc-300">
            <span>Industry / Sector</span>
            <input
              type="text"
              value={industry}
              onChange={(e) => setIndustry(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
            />
          </label>
          <label className="block space-y-1 text-xs font-medium text-zinc-300">
            <span>Annual Turnover (INR)</span>
            <input
              type="number"
              min={0}
              value={turnover}
              onChange={(e) => setTurnover(e.target.value)}
              placeholder="6500000"
              className="w-full px-3 py-2 text-sm font-mono border border-white/10 rounded-lg"
            />
          </label>
          <label className="block space-y-1 text-xs font-medium text-zinc-300">
            <span>Employee Count</span>
            <input
              type="number"
              min={0}
              value={employees}
              onChange={(e) => setEmployees(e.target.value)}
              placeholder="24"
              className="w-full px-3 py-2 text-sm font-mono border border-white/10 rounded-lg"
            />
          </label>
        </div>

        <div className="flex flex-wrap gap-6 text-xs text-zinc-300">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={hasPhysicalPremises} onChange={(e) => setHasPhysicalPremises(e.target.checked)} />
            Physical commercial premises
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={exportsGoods} onChange={(e) => setExportsGoods(e.target.checked)} />
            Exports / imports goods
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={handlesFood} onChange={(e) => setHandlesFood(e.target.checked)} />
            Handles food or beverages
          </label>
        </div>
        <div className="text-[11px] text-zinc-400">
          Note: Toggle additional flags such as interstate taxable supply and manufacturing directly inside ORACLE when running statutory threshold checks.
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/10">
          <div className="text-xs text-zinc-400">
            {organisations.length} saved workspace{organisations.length === 1 ? '' : 's'} in Firestore
          </div>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 cursor-pointer"
          >
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            {!user
              ? 'Sign in to Save Profile'
              : editingOrgId
                ? 'Update Workspace Profile'
                : 'Save Workspace Profile'}
          </button>
        </div>
      </form>

      {/* Saved Organisations Directory */}
      <section className="bg-[#0b0e15] border border-white/10 rounded-xl p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Building2 className="w-4 h-4 text-zinc-400" />
          <h2 className="text-sm font-semibold text-[#f5f5f2]">
            Saved Workspaces ({organisations.length})
          </h2>
        </div>
        {organisations.length === 0 ? (
          <div className="text-xs text-zinc-400">
            {user
              ? 'No business workspaces saved yet. Fill the profile form above to create your first workspace.'
              : 'Sign in with Google to view and edit saved organisation workspaces.'}
          </div>
        ) : (
          <div className="divide-y divide-white/[0.09] text-xs">
            {organisations.map((org) => (
              <div key={org.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-[#f5f5f2]">{org.name}</div>
                  <div className="text-zinc-400 font-mono mt-0.5">
                    {org.state || org.jurisdiction} · {org.industry}
                    {typeof org.annualTurnoverInr === 'number'
                      ? ` · ₹${org.annualTurnoverInr.toLocaleString('en-IN')}`
                      : ''}
                    {typeof org.employeeCount === 'number' ? ` · ${org.employeeCount} emp` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {onUpdateOrganisation && (
                    <button
                      type="button"
                      onClick={() => loadOrgForEdit(org)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-zinc-300 border border-white/10 hover:bg-white/[0.04] rounded-md cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" />
                      Edit
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onOpenModule('oracle')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#7da8ff] bg-[#1d4fd6]/15 hover:bg-[#1d4fd6]/30 rounded-md cursor-pointer"
                  >
                    ORACLE
                    <ArrowRight className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
