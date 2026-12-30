export type OrbitMode = 'mobile' | 'tablet' | 'desktop';

export interface OrbitRadii {
  rx: number;
  ry: number;
  cardW: number;
  cardH: number;
  stageMinH: number;
  mode: OrbitMode;
}

export interface OrbitPose {
  angle: number;
  x: number;
  y: number;
  bob: number;
  tiltDeg: number;
  scale: number;
  opacity: number;
  zIndex: number;
}

export interface OrbitCardMotionParams {
  index: number;
  total: number;
  baseTiltDeg: number;
  floatDurationSec: number;
  floatDelaySec: number;
}

export const ORBIT_PERIOD_SEC = 56;
export const MOBILE_ORBIT_PERIOD_SEC = 44;

export function getOrbitPeriodSec(mode: OrbitMode): number {
  return mode === 'mobile' ? MOBILE_ORBIT_PERIOD_SEC : ORBIT_PERIOD_SEC;
}

/**
 * Computes responsive elliptical orbit radii and card dimensions strictly around
 * the measured central hero container so cards orbit outside all four sides
 * without clipping or clustering below the hero.
 */
export function computeOrbitRadii(
  stageW: number,
  heroW: number,
  heroH: number,
  viewportH: number
): OrbitRadii {
  const mode: OrbitMode =
    stageW < 640 ? 'mobile' : stageW < 1024 ? 'tablet' : 'desktop';

  const cardW = mode === 'mobile' ? 76 : mode === 'tablet' ? 96 : 128;
  const cardH = mode === 'mobile' ? 92 : mode === 'tablet' ? 118 : 156;

  const hw = heroW / 2;
  const hh = heroH / 2;
  const chw = cardW / 2;
  const chh = cardH / 2;

  const padX = mode === 'mobile' ? 6 : mode === 'tablet' ? 18 : 36;
  const padY = mode === 'mobile' ? 20 : mode === 'tablet' ? 26 : 36;

  const minRx = hw + chw + padX;
  const minRy = hh + chh + padY;

  let rx: number;
  if (mode === 'mobile') {
    // Keep mini-orbit neatly inside mobile viewport width with zero horizontal overflow
    rx = Math.max(132, Math.min(stageW / 2 - chw - 6, 220));
  } else {
    const maxRx = Math.max(minRx, stageW / 2 - chw - (mode === 'tablet' ? 14 : 24));
    const idealRx = Math.min(stageW * 0.425, 580);
    rx = Math.max(minRx, Math.min(idealRx, maxRx));
  }

  const targetStageH = Math.max(
    viewportH - 64,
    mode === 'mobile' ? 680 : mode === 'tablet' ? 720 : 780
  );

  let ry =
    mode === 'mobile'
      ? Math.max(minRy, 250)
      : Math.min(Math.max(minRy + 12, targetStageH * 0.375), 348);

  // Guarantee corner clearance across all 360 degrees around the rectangular hero box
  if (mode !== 'mobile') {
    const minClearance = mode === 'tablet' ? 8 : 16;
    for (let step = 0; step < 18; step++) {
      let overlaps = false;
      for (let deg = 0; deg < 360; deg += 3) {
        const rad = (deg * Math.PI) / 180;
        const scale = 0.94 + 0.09 * Math.sin(rad);
        const cx = rx * Math.cos(rad);
        const cy = ry * Math.sin(rad);
        const gapX = Math.abs(cx) - (hw + chw * scale);
        const gapY = Math.abs(cy) - (hh + chh * scale);
        if (Math.max(gapX, gapY) < minClearance) {
          overlaps = true;
          break;
        }
      }
      if (!overlaps) break;
      ry += 12;
    }
  }

  const stageMinH = Math.max(
    targetStageH,
    Math.ceil((ry + chh * 1.12 + 28) * 2)
  );

  return { rx, ry, cardW, cardH, stageMinH, mode };
}

/**
 * Computes a single card's exact elliptical orbital pose, subtle floating bob,
 * individual tilt oscillation, 3D depth scale, opacity, and stacking index at time t.
 */
export function computeCardOrbitPose(
  radii: OrbitRadii,
  params: OrbitCardMotionParams,
  orbitAngleRad: number,
  elapsedSec: number
): OrbitPose {
  const baseAngle = (params.index / params.total) * Math.PI * 2;
  const angle = baseAngle + orbitAngleRad;

  const x = radii.rx * Math.cos(angle);
  const y = radii.ry * Math.sin(angle);

  const freq = (Math.PI * 2) / params.floatDurationSec;
  const bobAmp = radii.mode === 'mobile' ? 4 : 7;
  const bob = Math.sin(elapsedSec * freq + params.floatDelaySec) * bobAmp;
  const tiltDeg =
    params.baseTiltDeg +
    Math.cos(elapsedSec * (freq * 0.85) + params.floatDelaySec) * 2.4;

  const depthT = Math.sin(angle); // -1 at top (back), +1 at bottom (front)
  const scale =
    radii.mode === 'mobile'
      ? 0.88 + 0.12 * depthT
      : 0.94 + 0.09 * depthT;
  const opacity =
    radii.mode === 'mobile'
      ? 0.82 + 0.18 * ((depthT + 1) / 2)
      : 0.88 + 0.12 * ((depthT + 1) / 2);
  const zIndex = Math.round(12 + 8 * depthT); // 4..20, always below hero z-30

  return { angle, x, y, bob, tiltDeg, scale, opacity, zIndex };
}
