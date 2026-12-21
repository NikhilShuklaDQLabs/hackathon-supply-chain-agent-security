import { useEffect, useState } from "react";
import { useReducedMotion } from "motion/react";

type Point = { x: number; y: number };

/**
 * Two-bone inverse kinematics. Returns the joint between a fixed root and a target,
 * bending toward the side given by `bend`.
 */
export function solveJoint(root: Point, target: Point, upper: number, lower: number, bend: 1 | -1): Point {
  const dx = target.x - root.x;
  const dy = target.y - root.y;
  const raw = Math.hypot(dx, dy) || 0.001;
  const distance = Math.min(Math.max(raw, Math.abs(upper - lower) + 0.01), upper + lower - 0.01);
  const base = Math.atan2(dy, dx);
  const cosine = (upper * upper + distance * distance - lower * lower) / (2 * upper * distance);
  const offset = Math.acos(Math.min(1, Math.max(-1, cosine)));
  const angle = base + bend * offset;
  return { x: root.x + upper * Math.cos(angle), y: root.y + upper * Math.sin(angle) };
}

function reachable(root: Point, target: Point, upper: number, lower: number): Point {
  const dx = target.x - root.x;
  const dy = target.y - root.y;
  const raw = Math.hypot(dx, dy) || 0.001;
  const distance = Math.min(Math.max(raw, Math.abs(upper - lower) + 0.01), upper + lower - 0.01);
  return { x: root.x + (dx / raw) * distance, y: root.y + (dy / raw) * distance };
}

/** Foot position for one step cycle: planted and moving back, then lifted and swinging forward. */
function footTarget(phase: number, centre: number, ground: number, stride: number, lift: number): Point {
  const p = ((phase % 1) + 1) % 1;
  if (p < 0.6) {
    const t = p / 0.6;
    return { x: centre + stride / 2 - stride * t, y: ground };
  }
  const t = (p - 0.6) / 0.4;
  return { x: centre - stride / 2 + stride * t, y: ground - Math.sin(t * Math.PI) * lift };
}

const LEGS = [
  { hip: { x: 84, y: 62 }, phase: 0, far: false },
  { hip: { x: 84, y: 62 }, phase: 0.5, far: true },
  { hip: { x: 50, y: 62 }, phase: 0.5, far: false },
  { hip: { x: 50, y: 62 }, phase: 0, far: true },
];

const UPPER = 17;
const LOWER = 17;
const GROUND = 94;

export default function KinematicMeerkat({
  walking = true,
  size = 120,
  label = "MeriGuard meerkat walking",
  facing = 1,
}: {
  walking?: boolean;
  size?: number;
  label?: string;
  facing?: 1 | -1;
}) {
  const reduce = useReducedMotion();
  const [time, setTime] = useState(0);

  useEffect(() => {
    if (!walking || reduce) return;
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      setTime((now - start) / 1000);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [walking, reduce]);

  const active = walking && !reduce;
  const cycle = active ? time * 1.6 : 0.15;
  const bob = active ? Math.sin(cycle * Math.PI * 4) * 1.4 : 0;
  const tailSwing = active ? Math.sin(cycle * Math.PI * 2) * 5 : 0;
  const headTilt = active ? Math.sin(cycle * Math.PI * 2) * 2 : 0;
  const height = (size * 110) / 160;

  const legs = LEGS.map((leg) => {
    const hip = { x: leg.hip.x, y: leg.hip.y + bob };
    const target = reachable(hip, footTarget(cycle + leg.phase, leg.hip.x + (leg.hip.x > 60 ? 2 : -2), GROUND, 16, 7), UPPER, LOWER);
    const knee = solveJoint(hip, target, UPPER, LOWER, leg.hip.x > 60 ? -1 : 1);
    return { ...leg, hip, knee, foot: target };
  });

  return (
    <svg
      width={size}
      height={height}
      viewBox="0 0 160 110"
      role="img"
      aria-label={label}
      style={{ transform: facing === -1 ? "scaleX(-1)" : undefined, overflow: "visible" }}
    >
      <ellipse cx="68" cy={GROUND + 3} rx="40" ry="3.5" fill="#1e293b" opacity="0.12" />

      {/* Tail */}
      <path
        d={`M 44 ${60 + bob} C 26 ${58 + bob + tailSwing}, 16 ${44 + tailSwing}, ${20 + tailSwing * 0.6} ${24 + Math.abs(tailSwing) * 0.4}`}
        fill="none"
        stroke="#c9853f"
        strokeWidth="7"
        strokeLinecap="round"
      />
      <circle cx={20 + tailSwing * 0.6} cy={24 + Math.abs(tailSwing) * 0.4} r="4" fill="#4a3424" />

      {/* Far legs behind the body */}
      {legs
        .filter((leg) => leg.far)
        .map((leg, index) => (
          <g key={`far-${index}`} stroke="#a96f35" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" fill="none">
            <polyline points={`${leg.hip.x},${leg.hip.y} ${leg.knee.x},${leg.knee.y} ${leg.foot.x},${leg.foot.y}`} />
          </g>
        ))}

      {/* Body */}
      <ellipse cx="68" cy={52 + bob} rx="31" ry="15" fill="#d9954a" />
      <ellipse cx="70" cy={57 + bob} rx="22" ry="8" fill="#f0c48a" opacity="0.8" />

      {/* Neck and head */}
      <g transform={`rotate(${headTilt} 96 ${44 + bob})`}>
        <path d={`M 86 ${50 + bob} C 90 ${36 + bob}, 92 ${28 + bob}, 100 ${24 + bob}`} stroke="#d9954a" strokeWidth="15" strokeLinecap="round" fill="none" />
        <ellipse cx="106" cy={22 + bob} rx="15" ry="12" fill="#d9954a" />
        <ellipse cx="118" cy={26 + bob} rx="6" ry="4.5" fill="#efc38b" />
        <circle cx="122" cy={25 + bob} r="2.2" fill="#2b2118" />
        <circle cx="95" cy={15 + bob} r="4" fill="#c9853f" />
        <ellipse cx="109" cy={20 + bob} rx="5" ry="4.2" fill="#4a3424" opacity="0.35" />
        <circle cx="109" cy={20 + bob} r="2.6" fill="#1b140f" />
        <circle cx="110" cy={19 + bob} r="0.9" fill="#ffffff" />
      </g>

      {/* Near legs in front of the body */}
      {legs
        .filter((leg) => !leg.far)
        .map((leg, index) => (
          <g key={`near-${index}`} stroke="#c9853f" strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round" fill="none">
            <polyline points={`${leg.hip.x},${leg.hip.y} ${leg.knee.x},${leg.knee.y} ${leg.foot.x},${leg.foot.y}`} />
            <circle cx={leg.knee.x} cy={leg.knee.y} r="1.4" fill="#8a5a2b" stroke="none" />
            <line x1={leg.foot.x} y1={leg.foot.y} x2={leg.foot.x + 4} y2={leg.foot.y} stroke="#4a3424" strokeWidth="3" />
          </g>
        ))}
    </svg>
  );
}
