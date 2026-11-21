import { useEffect, useRef } from 'react';

interface RibbonSpec {
  x0: number;
  y0: number;
  cx1: number;
  cy1: number;
  cx2: number;
  cy2: number;
  x1: number;
  y1: number;
  width: number;
  speed: number;
  phase: number;
  drift: number;
  rippleFreq: number;
  rippleScale: number;
  depthColor: string;
  midColor: string;
  brightColor: string;
  highlightOffset: number;
  highlightWidth: number;
}

interface PointerState {
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  vx: number;
  vy: number;
  energy: number;
  targetEnergy: number;
  active: boolean;
}

const RIBBONS: RibbonSpec[] = [
  {
    x0: -0.08,
    y0: 0.44,
    cx1: 0.16,
    cy1: 0.24,
    cx2: 0.34,
    cy2: 0.08,
    x1: 0.48,
    y1: -0.08,
    width: 145,
    speed: 0.00024,
    phase: 0.4,
    drift: 0.022,
    rippleFreq: 3.1,
    rippleScale: 0.9,
    depthColor: '#1a2a47',
    midColor: '#355381',
    brightColor: '#759bd3',
    highlightOffset: -12,
    highlightWidth: 26,
  },
  {
    x0: -0.05,
    y0: 0.88,
    cx1: 0.08,
    cy1: 0.48,
    cx2: 0.44,
    cy2: 0.32,
    x1: 0.66,
    y1: -0.06,
    width: 170,
    speed: 0.0002,
    phase: 1.5,
    drift: 0.025,
    rippleFreq: 3.4,
    rippleScale: 1.0,
    depthColor: '#172741',
    midColor: '#42669b',
    brightColor: '#a6c8ff',
    highlightOffset: -10,
    highlightWidth: 28,
  },
  {
    x0: 0.14,
    y0: 1.08,
    cx1: 0.32,
    cy1: 0.68,
    cx2: 0.68,
    cy2: 0.42,
    x1: 0.92,
    y1: -0.08,
    width: 150,
    speed: 0.00026,
    phase: 2.8,
    drift: 0.028,
    rippleFreq: 3.6,
    rippleScale: 1.05,
    depthColor: '#203755',
    midColor: '#5278ad',
    brightColor: '#b0c9ff',
    highlightOffset: -6,
    highlightWidth: 24,
  },
  {
    x0: 0.38,
    y0: 1.12,
    cx1: 0.56,
    cy1: 0.64,
    cx2: 0.72,
    cy2: 0.34,
    x1: 1.06,
    y1: -0.02,
    width: 130,
    speed: 0.00022,
    phase: 4.1,
    drift: 0.024,
    rippleFreq: 3.2,
    rippleScale: 0.95,
    depthColor: '#1d2d49',
    midColor: '#476ba3',
    brightColor: '#c9dbff',
    highlightOffset: -4,
    highlightWidth: 20,
  },
  {
    x0: 0.62,
    y0: 1.08,
    cx1: 0.82,
    cy1: 0.78,
    cx2: 0.96,
    cy2: 0.44,
    x1: 1.08,
    y1: 0.06,
    width: 160,
    speed: 0.00018,
    phase: 5.2,
    drift: 0.02,
    rippleFreq: 2.9,
    rippleScale: 0.88,
    depthColor: '#1a2941',
    midColor: '#3e5d8f',
    brightColor: '#8baee6',
    highlightOffset: -14,
    highlightWidth: 22,
  },
  {
    x0: 0.18,
    y0: 1.04,
    cx1: 0.52,
    cy1: 0.92,
    cx2: 0.82,
    cy2: 0.54,
    x1: 0.66,
    y1: -0.08,
    width: 96,
    speed: 0.00028,
    phase: 0.9,
    drift: 0.026,
    rippleFreq: 3.8,
    rippleScale: 1.08,
    depthColor: '#243755',
    midColor: '#5b81ba',
    brightColor: '#e4edff',
    highlightOffset: -2,
    highlightWidth: 13,
  },
];

const SEGMENTS = 28;

function sampleRibbonPoints(
  r: RibbonSpec,
  w: number,
  h: number,
  simTime: number,
  pointer: PointerState,
): Array<{ x: number; y: number }> {
  const boost = 1 + pointer.energy * 0.18;
  const waveA = Math.sin(simTime * r.speed + r.phase) * r.drift * boost;
  const waveB = Math.cos(simTime * r.speed * 0.85 + r.phase) * r.drift * boost;

  const p0x = (r.x0 + waveA * 0.3) * w;
  const p0y = r.y0 * h;
  const p1x = (r.cx1 + waveA) * w;
  const p1y = (r.cy1 + waveB * 0.7) * h;
  const p2x = (r.cx2 - waveB) * w;
  const p2y = (r.cy2 + waveA * 0.7) * h;
  const p3x = (r.x1 + waveB * 0.35) * w;
  const p3y = r.y1 * h;

  const radius = Math.max(240, Math.min(w, h) * 0.56);
  const clampedVx = Math.max(-14, Math.min(14, pointer.vx));
  const clampedVy = Math.max(-14, Math.min(14, pointer.vy));
  const points: Array<{ x: number; y: number }> = [];

  for (let i = 0; i <= SEGMENTS; i++) {
    const u = i / SEGMENTS;
    const inv = 1 - u;

    // Cubic Bezier position
    const bx =
      inv * inv * inv * p0x +
      3 * inv * inv * u * p1x +
      3 * inv * u * u * p2x +
      u * u * u * p3x;
    const by =
      inv * inv * inv * p0y +
      3 * inv * inv * u * p1y +
      3 * inv * u * u * p2y +
      u * u * u * p3y;

    // Cubic Bezier tangent for perpendicular silk sway
    const tx =
      3 * inv * inv * (p1x - p0x) +
      6 * inv * u * (p2x - p1x) +
      3 * u * u * (p3x - p2x);
    const ty =
      3 * inv * inv * (p1y - p0y) +
      6 * inv * u * (p2y - p1y) +
      3 * u * u * (p3y - p2y);
    const tLen = Math.hypot(tx, ty) || 1;
    const nx = -ty / tLen;
    const ny = tx / tLen;

    const envelope = Math.sin(u * Math.PI);

    // Slow, serene ambient breeze across the ribbons
    const breeze =
      Math.sin(u * r.rippleFreq - simTime * 0.00095 + r.phase * 1.4) *
      (3.5 + pointer.energy * 4.5) *
      r.rippleScale *
      envelope;

    let x = bx + nx * breeze;
    let y = by + ny * breeze;

    // Gentle "gliding over grass" sway near the cursor
    if (pointer.energy > 0.004) {
      const dx = x - pointer.x;
      const dy = y - pointer.y;
      const dist = Math.hypot(dx, dy);
      if (dist < radius) {
        const proximity = 1 - dist / radius;
        const influence = Math.pow(proximity, 2.2) * pointer.energy * envelope;
        const dirX = dist > 0.001 ? dx / dist : nx;
        const dirY = dist > 0.001 ? dy / dist : ny;

        const softWave =
          Math.sin(dist * 0.013 - simTime * 0.002 + r.phase) *
          5.5 *
          influence *
          r.rippleScale;

        const gentlePart = 11 * influence;
        x += dirX * gentlePart + nx * softWave + clampedVx * influence * 0.55;
        y += dirY * gentlePart + ny * softWave + clampedVy * influence * 0.55;
      }
    }

    points.push({ x, y });
  }

  return points;
}

function traceSmoothPoints(
  ctx: CanvasRenderingContext2D,
  pts: Array<{ x: number; y: number }>,
  offsetX = 0,
  offsetY = 0,
) {
  if (pts.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(pts[0].x + offsetX, pts[0].y + offsetY);
  for (let i = 1; i < pts.length - 1; i++) {
    const midX = (pts[i].x + pts[i + 1].x) * 0.5 + offsetX;
    const midY = (pts[i].y + pts[i + 1].y) * 0.5 + offsetY;
    ctx.quadraticCurveTo(pts[i].x + offsetX, pts[i].y + offsetY, midX, midY);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last.x + offsetX, last.y + offsetY);
}

export function FluidSilkCanvas() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const container = canvas.parentElement ?? canvas;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let rafId = 0;
    let width = 0;
    let height = 0;
    let lastTimestamp = 0;
    let simTime = 1200;

    const pointer: PointerState = {
      x: 0,
      y: 0,
      targetX: 0,
      targetY: 0,
      vx: 0,
      vy: 0,
      energy: 0,
      targetEnergy: 0,
      active: false,
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (!pointer.active) {
        pointer.x = width * 0.5;
        pointer.y = height * 0.5;
        pointer.targetX = pointer.x;
        pointer.targetY = pointer.y;
      }
    };

    const onPointerMove = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const nextX = event.clientX - rect.left;
      const nextY = event.clientY - rect.top;
      if (!pointer.active) {
        pointer.x = nextX;
        pointer.y = nextY;
        pointer.active = true;
      }
      pointer.targetX = nextX;
      pointer.targetY = nextY;
      pointer.targetEnergy = 1;
    };

    const onPointerLeave = () => {
      pointer.targetEnergy = 0;
      pointer.active = false;
    };

    container.addEventListener('pointermove', onPointerMove, { passive: true });
    container.addEventListener('pointerleave', onPointerLeave, { passive: true });

    const draw = (timestamp: number) => {
      const dt = lastTimestamp ? Math.min(32, timestamp - lastTimestamp) : 16;
      lastTimestamp = timestamp;

      // Smoothly accumulate time without phase jumps on hover
      if (!reducedMotion) {
        simTime += dt * (1 + pointer.energy * 0.22);
      }

      // Ultra-smooth gliding pointer damping
      const prevX = pointer.x;
      const prevY = pointer.y;
      pointer.x += (pointer.targetX - pointer.x) * 0.055;
      pointer.y += (pointer.targetY - pointer.y) * 0.055;
      pointer.vx = pointer.vx * 0.88 + (pointer.x - prevX) * 0.35;
      pointer.vy = pointer.vy * 0.88 + (pointer.y - prevY) * 0.35;
      pointer.energy +=
        (pointer.targetEnergy - pointer.energy) *
        (pointer.targetEnergy > pointer.energy ? 0.038 : 0.022);

      // Deep pine-obsidian base matching Gitmas --night
      const bg = ctx.createLinearGradient(0, 0, width, height);
      bg.addColorStop(0, '#121b2a');
      bg.addColorStop(0.5, '#243755');
      bg.addColorStop(1, '#101827');
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, width, height);

      // Soft ambient emerald underglow
      const glowA = ctx.createRadialGradient(
        width * 0.28,
        height * 0.22,
        10,
        width * 0.28,
        height * 0.22,
        width * 0.75,
      );
      glowA.addColorStop(0, `rgba(70, 105, 170, ${0.42 + pointer.energy * 0.06})`);
      glowA.addColorStop(0.55, 'rgba(37, 59, 100, 0.16)');
      glowA.addColorStop(1, 'rgba(18, 27, 42, 0)');
      ctx.fillStyle = glowA;
      ctx.fillRect(0, 0, width, height);

      const glowB = ctx.createRadialGradient(
        width * 0.75,
        height * 0.78,
        10,
        width * 0.75,
        height * 0.78,
        width * 0.7,
      );
      glowB.addColorStop(0, `rgba(79, 114, 179, ${0.34 + pointer.energy * 0.06})`);
      glowB.addColorStop(0.6, 'rgba(34, 53, 89, 0.14)');
      glowB.addColorStop(1, 'rgba(18, 27, 42, 0)');
      ctx.fillStyle = glowB;
      ctx.fillRect(0, 0, width, height);

      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      const scale = Math.max(0.75, Math.min(1.25, width / 560));

      for (const r of RIBBONS) {
        const pts = sampleRibbonPoints(r, width, height, simTime, pointer);

        // 1. Deep velvet fold shadow
        ctx.save();
        ctx.globalCompositeOperation = 'source-over';
        ctx.shadowColor = 'rgba(9, 15, 27, 0.85)';
        ctx.shadowBlur = 42 * scale;
        ctx.strokeStyle = r.depthColor;
        ctx.lineWidth = r.width * scale;
        traceSmoothPoints(ctx, pts, 8, 10);
        ctx.stroke();
        ctx.restore();

        // 2. Luminous blue body gradient
        ctx.save();
        const grad = ctx.createLinearGradient(0, height, width, 0);
        grad.addColorStop(0, r.depthColor);
        grad.addColorStop(0.32, r.midColor);
        grad.addColorStop(0.72, r.brightColor);
        grad.addColorStop(1, r.midColor);
        ctx.shadowColor = 'rgba(48, 78, 128, 0.55)';
        ctx.shadowBlur = (24 + pointer.energy * 5) * scale;
        ctx.strokeStyle = grad;
        ctx.lineWidth = r.width * 0.62 * scale;
        traceSmoothPoints(ctx, pts);
        ctx.stroke();
        ctx.restore();

        // 3. Soft liquid sheen band
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        const sheen = ctx.createLinearGradient(0, height * 0.9, width, height * 0.1);
        sheen.addColorStop(0, 'rgba(117, 156, 225, 0.2)');
        sheen.addColorStop(0.45, `rgba(176, 201, 255, ${0.56 + pointer.energy * 0.08})`);
        sheen.addColorStop(0.8, `rgba(232, 241, 255, ${0.7 + pointer.energy * 0.08})`);
        sheen.addColorStop(1, 'rgba(133, 170, 233, 0.24)');
        ctx.shadowColor = 'rgba(156, 187, 241, 0.52)';
        ctx.shadowBlur = (16 + pointer.energy * 4) * scale;
        ctx.strokeStyle = sheen;
        ctx.lineWidth = r.highlightWidth * scale;
        traceSmoothPoints(ctx, pts, r.highlightOffset, r.highlightOffset * 0.6);
        ctx.stroke();
        ctx.restore();

        // 4. Crisp specular silk crest
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        ctx.strokeStyle = `rgba(235, 243, 255, ${0.76 + pointer.energy * 0.1})`;
        ctx.shadowColor = 'rgba(176, 201, 255, 0.78)';
        ctx.shadowBlur = (10 + pointer.energy * 3) * scale;
        ctx.lineWidth = Math.max(2.5, r.highlightWidth * 0.26 * scale);
        traceSmoothPoints(ctx, pts, r.highlightOffset * 1.15, r.highlightOffset * 0.7);
        ctx.stroke();
        ctx.restore();
      }

      // Tranquil cursor light halo gliding softly over the silk
      if (pointer.energy > 0.01) {
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        const cursorLight = ctx.createRadialGradient(
          pointer.x,
          pointer.y,
          10,
          pointer.x,
          pointer.y,
          230 * scale,
        );
        cursorLight.addColorStop(0, `rgba(176, 201, 255, ${0.14 * pointer.energy})`);
        cursorLight.addColorStop(0.5, `rgba(133, 170, 233, ${0.07 * pointer.energy})`);
        cursorLight.addColorStop(1, 'rgba(48, 78, 128, 0)');
        ctx.fillStyle = cursorLight;
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
      }

      // Subtle vignette at top/bottom for depth
      const vignette = ctx.createLinearGradient(0, 0, 0, height);
      vignette.addColorStop(0, 'rgba(15, 23, 39, 0.22)');
      vignette.addColorStop(0.5, 'rgba(15, 23, 39, 0)');
      vignette.addColorStop(1, 'rgba(12, 19, 33, 0.42)');
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = vignette;
      ctx.fillRect(0, 0, width, height);

      if (!reducedMotion) {
        rafId = window.requestAnimationFrame(draw);
      }
    };

    resize();
    const observer = new ResizeObserver(() => {
      resize();
      if (reducedMotion) draw(1200);
    });
    observer.observe(canvas);

    rafId = window.requestAnimationFrame(draw);

    return () => {
      container.removeEventListener('pointermove', onPointerMove);
      container.removeEventListener('pointerleave', onPointerLeave);
      observer.disconnect();
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return <canvas ref={canvasRef} className="gs-silk-canvas" aria-hidden="true" />;
}
