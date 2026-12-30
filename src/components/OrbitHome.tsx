import { type CSSProperties, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, Grid3X3, Mic, Orbit, Search, X } from 'lucide-react';
import {
  AEGIS_MODULES,
  MODULE_CATEGORIES,
  type AegisModuleDef,
  type ModuleCategory,
  type ModuleSlug,
} from '../lib/modules';
import {
  computeCardOrbitPose,
  computeOrbitRadii,
  getOrbitPeriodSec,
  type OrbitMode,
  type OrbitRadii,
} from '../lib/orbitMath';

interface OrbitHomeProps {
  viewMode: 'orbit' | 'grid';
  category: 'All' | ModuleCategory;
  searchQuery: string;
  moduleCounts: Record<ModuleSlug, string>;
  onViewModeChange: (mode: 'orbit' | 'grid') => void;
  onCategoryChange: (cat: 'All' | ModuleCategory) => void;
  onSearchChange: (q: string) => void;
  onOpenModule: (slug: ModuleSlug) => void;
  onOpenConversation: () => void;
}

type CardVariant = 'full' | OrbitMode;

function DossierCardFace({
  mod,
  metric,
  variant = 'full',
}: {
  mod: AegisModuleDef;
  metric: string;
  variant?: CardVariant;
}) {
  const isFull = variant === 'full';
  const isDesktop = variant === 'desktop';
  const isTablet = variant === 'tablet';
  const isMobile = variant === 'mobile';

  const sizeStyle: CSSProperties = isFull
    ? { width: '100%', height: '220px' }
    : isDesktop
      ? { width: '128px', height: '156px' }
      : isTablet
        ? { width: '96px', height: '118px' }
        : { width: '76px', height: '92px' };

  const spineWidth = isFull ? '18px' : isDesktop ? '14px' : isTablet ? '11px' : '9px';
  const contentPad = isFull
    ? '18px 18px 16px 30px'
    : isDesktop
      ? '11px 11px 10px 21px'
      : isTablet
        ? '8px 8px 8px 16px'
        : '6px 5px 6px 13px';

  return (
    <div
      className="aegis-dossier-3d rounded-[8px] overflow-hidden flex flex-col justify-between text-left border border-white/15"
      style={
        {
          backgroundColor: mod.cover,
          color: mod.ink,
          '--card-glow': `${mod.cover}aa`,
          boxShadow: `0 22px 48px -14px rgba(0,0,0,0.88), 0 0 28px -10px ${mod.cover}66`,
          ...sizeStyle,
        } as CSSProperties
      }
    >
      {/* Left 3D Spine Strip */}
      <div
        className="absolute inset-y-0 left-0 flex flex-col justify-between items-center py-2"
        style={{
          width: spineWidth,
          backgroundColor: mod.spine,
          color: mod.spineInk,
        }}
      >
        <span
          className={`font-mono font-semibold tracking-wider opacity-85 ${
            isMobile ? 'text-[6.5px]' : isTablet ? 'text-[7.5px]' : 'text-[9px]'
          }`}
        >
          {mod.number}
        </span>
        <span
          className={`block rounded-full ${isMobile ? 'w-1 h-1' : 'w-1.5 h-1.5'}`}
          style={{ backgroundColor: mod.endpaper }}
        />
      </div>

      {/* Cover content */}
      <div className="flex flex-col justify-between h-full" style={{ padding: contentPad }}>
        <div className="flex items-start justify-between gap-1">
          <span
            className={`font-mono font-semibold uppercase tracking-[0.12em] opacity-75 truncate ${
              isMobile ? 'text-[6px]' : isTablet ? 'text-[7px]' : isDesktop ? 'text-[9px]' : 'text-[10px]'
            }`}
          >
            {mod.category}
          </span>
          {!isMobile && (
            <ArrowUpRight className={`${isTablet ? 'w-2.5 h-2.5' : 'w-3.5 h-3.5'} opacity-60 shrink-0`} />
          )}
        </div>

        <div className="space-y-0.5">
          <div
            className={`font-bold tracking-[-0.03em] leading-none ${
              isMobile
                ? 'text-[9.5px]'
                : isTablet
                  ? 'text-[12px]'
                  : isDesktop
                    ? 'text-[15.5px]'
                    : 'text-[26px]'
            }`}
          >
            {mod.name}
          </div>
          <div
            className={`font-medium opacity-85 leading-tight line-clamp-2 ${
              isMobile ? 'text-[7px]' : isTablet ? 'text-[8.5px]' : isDesktop ? 'text-[10px]' : 'text-[13px]'
            }`}
          >
            {mod.title}
          </div>
          {isFull && (
            <p className="text-[12px] opacity-75 leading-relaxed pt-1 line-clamp-2">
              {mod.shortDesc}
            </p>
          )}
        </div>

        <div className="flex items-center justify-between gap-1 pt-1 border-t border-current/15">
          <span
            className={`font-mono font-medium tabular-nums truncate opacity-85 ${
              isMobile ? 'text-[6.5px]' : isTablet ? 'text-[7.5px]' : isDesktop ? 'text-[9.5px]' : 'text-[10px]'
            }`}
          >
            {metric}
          </span>
          <span
            className={`${isMobile ? 'w-2' : isTablet ? 'w-3' : 'w-4'} h-1 rounded-full shrink-0`}
            style={{ backgroundColor: mod.endpaper }}
          />
        </div>
      </div>
    </div>
  );
}

function getInitialMode(): OrbitMode {
  if (typeof window === 'undefined') return 'desktop';
  if (window.innerWidth < 640) return 'mobile';
  if (window.innerWidth < 1024) return 'tablet';
  return 'desktop';
}

export function OrbitHome({
  viewMode,
  category,
  searchQuery,
  moduleCounts,
  onViewModeChange,
  onCategoryChange,
  onSearchChange,
  onOpenModule,
  onOpenConversation,
}: OrbitHomeProps) {
  const q = searchQuery.trim().toLowerCase();
  const matches = (mod: AegisModuleDef) => {
    const matchesCat = category === 'All' || mod.category === category;
    const matchesSearch =
      !q ||
      mod.name.toLowerCase().includes(q) ||
      mod.title.toLowerCase().includes(q) ||
      mod.shortDesc.toLowerCase().includes(q) ||
      mod.category.toLowerCase().includes(q);
    return matchesCat && matchesSearch;
  };

  const matchedModules = AEGIS_MODULES.filter(matches);

  // Refs for zero-rerender requestAnimationFrame orbital animation
  const stageRef = useRef<HTMLDivElement | null>(null);
  const heroRef = useRef<HTMLDivElement | null>(null);
  const ringPrimaryRef = useRef<HTMLDivElement | null>(null);
  const ringOuterRef = useRef<HTMLDivElement | null>(null);
  const beaconRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const cardRefs = useRef<(HTMLDivElement | null)[]>([]);
  const hoveredIndexRef = useRef<number | null>(null);
  const radiiRef = useRef<OrbitRadii | null>(null);
  const [orbitMode, setOrbitMode] = useState<OrbitMode>(getInitialMode);

  useLayoutEffect(() => {
    if (viewMode !== 'orbit') return;
    const stage = stageRef.current;
    const hero = heroRef.current;
    if (!stage || !hero) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let orbitAngle = 0; // radians
    let elapsedSec = 0;
    let speedFactor = 1; // eases smoothly 1 -> 0 on hover, 0 -> 1 on leave
    let lastTs = performance.now();
    let rafId = 0;

    const syncRingAndStage = (radii: OrbitRadii) => {
      stage.style.minHeight = `${radii.stageMinH}px`;
      if (ringPrimaryRef.current) {
        ringPrimaryRef.current.style.width = `${Math.round(radii.rx * 2)}px`;
        ringPrimaryRef.current.style.height = `${Math.round(radii.ry * 2)}px`;
      }
      if (ringOuterRef.current) {
        ringOuterRef.current.style.width = `${Math.round(radii.rx * 2.16)}px`;
        ringOuterRef.current.style.height = `${Math.round(radii.ry * 2.12)}px`;
      }
      for (let i = 0; i < cardRefs.current.length; i++) {
        const el = cardRefs.current[i];
        if (!el) continue;
        el.style.width = `${radii.cardW}px`;
        el.style.height = `${radii.cardH}px`;
      }
    };

    const paintFrame = () => {
      const radii = radiiRef.current;
      if (!radii) return;
      const total = AEGIS_MODULES.length;
      const hovered = hoveredIndexRef.current;

      for (let i = 0; i < total; i++) {
        const el = cardRefs.current[i];
        if (!el) continue;
        const mod = AEGIS_MODULES[i];
        const pose = computeCardOrbitPose(
          radii,
          {
            index: i,
            total,
            baseTiltDeg: mod.tiltDeg,
            floatDurationSec: mod.floatDurationSec,
            floatDelaySec: mod.floatDelaySec,
          },
          orbitAngle,
          elapsedSec
        );
        const isHovered = hovered === i;
        el.style.transform = `translate3d(${pose.x.toFixed(2)}px, ${(pose.y + pose.bob).toFixed(2)}px, 0) translate(-50%, -50%) scale(${pose.scale.toFixed(4)}) rotate(${(isHovered ? 0 : pose.tiltDeg).toFixed(2)}deg)`;
        el.style.opacity = isHovered ? '1' : pose.opacity.toFixed(3);
        el.style.zIndex = isHovered ? '28' : String(pose.zIndex);
      }

      // Advance decorative beacon dots along exact elliptical track
      const beaconOffsets = [0.42, Math.PI + 0.42];
      for (let b = 0; b < beaconOffsets.length; b++) {
        const dot = beaconRefs.current[b];
        if (!dot) continue;
        const a = orbitAngle + beaconOffsets[b];
        const bx = radii.rx * Math.cos(a);
        const by = radii.ry * Math.sin(a);
        dot.style.transform = `translate3d(${bx.toFixed(2)}px, ${by.toFixed(2)}px, 0)`;
      }
    };

    const measure = () => {
      const stageRect = stage.getBoundingClientRect();
      const heroRect = hero.getBoundingClientRect();
      if (stageRect.width < 10) return;

      const radii = computeOrbitRadii(
        stageRect.width,
        heroRect.width || 360,
        heroRect.height || 260,
        window.innerHeight
      );
      radiiRef.current = radii;
      syncRingAndStage(radii);
      setOrbitMode((prev) => (prev === radii.mode ? prev : radii.mode));
      paintFrame();
    };

    measure();

    const ro = new ResizeObserver(measure);
    ro.observe(stage);
    ro.observe(hero);
    window.addEventListener('resize', measure, { passive: true });

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;

      const targetSpeed = hoveredIndexRef.current !== null ? 0 : 1;
      // Smooth exponential ease for deceleration/acceleration
      speedFactor += (targetSpeed - speedFactor) * Math.min(1, dt * 8);

      const radii = radiiRef.current;
      if (radii) {
        const angularVelocity = (Math.PI * 2) / getOrbitPeriodSec(radii.mode);
        orbitAngle = (orbitAngle + angularVelocity * dt * speedFactor) % (Math.PI * 2);
        elapsedSec += dt * (0.2 + 0.8 * speedFactor);
      }

      paintFrame();
      rafId = requestAnimationFrame(tick);
    };

    if (!prefersReduced) {
      rafId = requestAnimationFrame(tick);
    }

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      ro.disconnect();
      window.removeEventListener('resize', measure);
      stage.style.minHeight = '';
    };
  }, [viewMode]);

  return (
    <div
      className={`aegis-orbit-bg aegis-grid-texture relative w-full overflow-x-clip ${
        viewMode === 'orbit' ? 'min-h-[calc(100vh-4rem)]' : 'flex flex-col items-start justify-start'
      }`}
    >
      {viewMode === 'orbit' ? (
        /* Unified Continuous 360° Orbit Stage (cards orbit OUTSIDE the centered hero on desktop, tablet & mobile) */
        <div
          key="orbit-stage"
          ref={stageRef}
          className="relative w-full min-h-[760px] flex items-center justify-center overflow-visible"
        >
          {/* Ambient Elliptical Guide Rings & Beacon Dots (strictly behind cards & hero) */}
          <div className="absolute inset-0 z-0 pointer-events-none" aria-hidden="true">
            <div
              ref={ringPrimaryRef}
              className="aegis-orbit-ring-primary absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
            />
            <div
              ref={ringOuterRef}
              className="aegis-orbit-ring-outer absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
            />
            <span
              ref={(el) => {
                beaconRefs.current[0] = el;
              }}
              className="aegis-orbit-beacon-dot"
            />
            <span
              ref={(el) => {
                beaconRefs.current[1] = el;
              }}
              className="aegis-orbit-beacon-dot"
              style={{ background: '#f5e72d', boxShadow: '0 0 12px 2px rgba(245, 231, 45, 0.72)' }}
            />
          </div>

          {/* All 12 Rotating Intelligence Cards Orbiting Around the Central Hero Box */}
          <div className="absolute inset-0 z-10 pointer-events-none">
            {AEGIS_MODULES.map((mod, index) => {
              const isMatch = matches(mod);
              return (
                <div
                  key={mod.id}
                  ref={(el) => {
                    cardRefs.current[index] = el;
                  }}
                  className="aegis-orbit-item"
                >
                  <button
                    type="button"
                    onClick={() => onOpenModule(mod.id)}
                    onMouseEnter={() => {
                      hoveredIndexRef.current = index;
                    }}
                    onMouseLeave={() => {
                      if (hoveredIndexRef.current === index) {
                        hoveredIndexRef.current = null;
                      }
                    }}
                    onFocus={() => {
                      hoveredIndexRef.current = index;
                    }}
                    onBlur={() => {
                      if (hoveredIndexRef.current === index) {
                        hoveredIndexRef.current = null;
                      }
                    }}
                    style={{
                      opacity: isMatch ? 1 : 0.16,
                      filter: isMatch ? 'none' : 'grayscale(0.75)',
                    }}
                    className="aegis-orbit-card-btn cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 rounded-[8px]"
                    title={`${mod.name} — ${mod.title}`}
                  >
                    <DossierCardFace mod={mod} metric={moduleCounts[mod.id]} variant={orbitMode} />
                  </button>
                </div>
              );
            })}
          </div>

          {/* Stationary Central Hero Anchor (compact, centered, always above orbiting cards) */}
          <div className="relative z-30 flex items-center justify-center px-3 pointer-events-none w-full">
            <div
              ref={heroRef}
              className="pointer-events-auto w-full max-w-[264px] sm:max-w-[344px] lg:max-w-[448px] text-center bg-[#07080c]/88 backdrop-blur-md border border-white/12 rounded-3xl px-4 py-4 sm:px-5 sm:py-5 lg:px-7 lg:py-6 shadow-[0_32px_90px_-24px_rgba(0,0,0,0.95)]"
            >
              <div className="font-mono text-[8.5px] sm:text-[9.5px] lg:text-[10.5px] uppercase tracking-[0.16em] text-zinc-400 mb-1.5 lg:mb-2.5">
                AEGIS OneVoice · Twelve Regulatory Intelligences
              </div>
              <h1
                className="font-bold tracking-[-0.04em] leading-[1.04] text-[#f5f5f2]"
                style={{ fontSize: 'clamp(20px, 2.7vw, 40px)', textWrap: 'balance' }}
              >
                <span className="block">One Voice.</span>
                <span className="block whitespace-nowrap">
                  Infinite{' '}
                  <span className="mini-dossier-wrap" aria-hidden="true">
                    <span className="mini-dossier">
                      <span
                        className="block absolute inset-0 rounded-[3px] shadow-md flex flex-col justify-between p-[14%]"
                        style={{ backgroundColor: '#1d4fd6', transform: 'translateZ(5px)' }}
                      >
                        <span className="block w-full h-[14%] rounded-full bg-[#f5e72d]" />
                        <span className="block w-[72%] h-[10%] rounded-full bg-white/85" />
                        <span className="block w-[50%] h-[8%] rounded-full bg-white/55" />
                      </span>
                      <span
                        className="block absolute inset-y-0 left-0 w-[10px] rounded-l-[2px]"
                        style={{
                          backgroundColor: '#153ba3',
                          transformOrigin: 'left center',
                          transform: 'rotateY(-90deg)',
                        }}
                      />
                      <span
                        className="block absolute inset-0 rounded-[3px]"
                        style={{ backgroundColor: '#f5e72d', transform: 'translateZ(-5px)' }}
                      />
                    </span>
                  </span>{' '}
                  Possibilities.
                </span>
              </h1>

              <p className="mt-1.5 lg:mt-2.5 text-[10.5px] sm:text-[11px] lg:text-[12.5px] text-zinc-400 leading-[1.45] max-w-[40ch] mx-auto">
                Evidence-grounded verification, regulatory research, multilingual voice onboarding, and human-approved compliance workflows for Indian businesses.
              </p>

              {/* Primary CTAs */}
              <div className="mt-2.5 lg:mt-4 flex flex-col sm:flex-row items-center justify-center gap-1.5 sm:gap-2.5">
                <button
                  type="button"
                  onClick={() => onViewModeChange('grid')}
                  className="w-full sm:w-auto h-7 sm:h-8 lg:h-9 px-3 sm:px-3.5 lg:px-4 rounded-full bg-[#f5f5f2] text-[#050507] text-[10.5px] lg:text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap hover:bg-white transition-colors cursor-pointer"
                >
                  <Grid3X3 className="w-3 h-3 lg:w-3.5 lg:h-3.5 shrink-0" />
                  Explore Intelligence
                </button>
                <button
                  type="button"
                  onClick={onOpenConversation}
                  className="w-full sm:w-auto h-7 sm:h-8 lg:h-9 px-3 sm:px-3.5 lg:px-4 rounded-full border border-white/25 bg-white/5 text-[#f5f5f2] text-[10.5px] lg:text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap hover:bg-white/12 hover:border-white/50 transition-colors cursor-pointer"
                >
                  <Mic className="w-3 h-3 lg:w-3.5 lg:h-3.5 text-[#f0491f] shrink-0" />
                  Start a Conversation
                </button>
              </div>

              {/* Search modules inline */}
              <div className="mt-2 lg:mt-3 max-w-[356px] mx-auto relative">
                <Search className="w-3 h-3 lg:w-3.5 lg:h-3.5 text-zinc-500 absolute left-2.5 lg:left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => onSearchChange(e.target.value)}
                  placeholder="Search intelligence modules"
                  className="w-full h-7 lg:h-9 pl-7 lg:pl-9 pr-6 lg:pr-8 text-[10.5px] lg:text-xs rounded-full bg-white/5 border border-white/15 text-[#f5f5f2] placeholder:text-zinc-500 focus:outline-none focus:border-white/40"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => onSearchChange('')}
                    aria-label="Clear module search"
                    className="p-1 text-zinc-400 hover:text-white absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>

              {/* Category Filter Buttons */}
              <div className="mt-2 lg:mt-3 flex flex-wrap items-center justify-center gap-1 lg:gap-1.5">
                {MODULE_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => onCategoryChange(cat)}
                    className={`px-2 py-0.5 lg:px-2.5 lg:py-1 rounded-full text-[9.5px] lg:text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      category === cat
                        ? 'bg-[#f5f5f2] text-[#050507]'
                        : 'text-zinc-300 border border-white/15 bg-white/5 hover:border-white/35 hover:text-white'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              {matchedModules.length === 0 && (
                <p className="mt-2 text-[10.5px] text-zinc-400">
                  No intelligence modules match &ldquo;{searchQuery}&rdquo;.
                </p>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* Grid View Mode */
        <div
          key="grid-workspace"
          className="w-full max-w-[1360px] mx-auto px-3 sm:px-5 lg:px-6 pt-2 pb-4 flex flex-col items-stretch justify-start"
        >
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-2 border-b border-white/10 pb-2">
            <div className="space-y-0.5 max-w-2xl">
              <div className="font-mono text-[11px] uppercase tracking-[0.2em] text-zinc-400">
                Intelligence Library · {matchedModules.length} of {AEGIS_MODULES.length} modules
              </div>
              <h1 className="text-3xl sm:text-4xl font-bold tracking-[-0.03em] leading-tight text-[#f5f5f2]">
                One Voice. Infinite Possibilities.
              </h1>
              <p className="text-sm text-zinc-400 leading-snug">
                Select any intelligence module below to launch its live, Firestore-backed workspace.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onViewModeChange('orbit')}
                className="h-8 px-3.5 rounded-full border border-white/20 bg-white/5 text-[#f5f5f2] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-white/10 cursor-pointer"
              >
                <Orbit className="w-3.5 h-3.5" />
                Back to Orbit
              </button>
              <button
                type="button"
                onClick={onOpenConversation}
                className="h-8 px-3.5 rounded-full bg-[#f5f5f2] text-[#050507] text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-white cursor-pointer"
              >
                <Mic className="w-3.5 h-3.5 text-[#f0491f]" />
                Start a Conversation
              </button>
            </div>
          </div>

          <div className="mt-2 flex flex-col md:flex-row md:items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {MODULE_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => onCategoryChange(cat)}
                  className={`px-3 py-1 rounded-full text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    category === cat
                      ? 'bg-[#f5f5f2] text-[#050507]'
                      : 'text-zinc-300 border border-white/15 bg-white/5 hover:border-white/35'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
            <div className="relative w-full md:w-80">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Search intelligence modules"
                className="w-full pl-8 pr-8 py-1.5 text-xs rounded-full bg-white/5 border border-white/15 text-[#f5f5f2] placeholder:text-zinc-500 focus:outline-none focus:border-white/40"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onSearchChange('')}
                  className="p-1 text-zinc-400 hover:text-white absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {matchedModules.length > 0 ? (
            <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2 content-start items-start justify-items-stretch">
              {matchedModules.map((mod) => (
                <button
                  key={mod.id}
                  type="button"
                  onClick={() => onOpenModule(mod.id)}
                  className="aegis-grid-card block w-full min-w-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white rounded-[8px]"
                >
                  <DossierCardFace mod={mod} metric={moduleCounts[mod.id]} variant="full" />
                </button>
              ))}
            </div>
          ) : (
            <div className="mt-3 py-8 text-center space-y-2 border border-white/10 rounded-2xl bg-white/[0.02]">
              <p className="text-sm text-zinc-300">
                No intelligence modules match &ldquo;{searchQuery}&rdquo;.
              </p>
              <button
                type="button"
                onClick={() => {
                  onSearchChange('');
                  onCategoryChange('All');
                }}
                className="px-4 py-1.5 text-xs font-medium rounded-full bg-[#f5f5f2] text-[#050507] cursor-pointer"
              >
                Reset filters
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
