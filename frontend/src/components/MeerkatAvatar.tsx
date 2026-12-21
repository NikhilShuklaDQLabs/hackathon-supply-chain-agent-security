import { useEffect, useId, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";

export type MeerkatState = "idle" | "attentive" | "thinking" | "running" | "streaming" | "success" | "alert" | "skipped" | "failed";

const STATE_LABEL: Record<MeerkatState, string> = {
  idle: "Idle",
  attentive: "Attentive",
  thinking: "Thinking",
  running: "Running",
  streaming: "Streaming results",
  success: "Completed",
  alert: "Issue found",
  skipped: "Skipped",
  failed: "Failed",
};

// Eye centres measured on the 387 × 387 logo image.
const EYES = [
  { cx: 157, cy: 137 },
  { cx: 230, cy: 137 },
];

export function MeerkatLogo({ size = 40, className = "" }: { size?: number; className?: string }) {
  return (
    <img
      src="/meriguard-meerkat.png"
      alt="MeriGuard meerkat"
      width={size}
      height={size}
      className={`shrink-0 object-contain ${className}`}
      draggable={false}
    />
  );
}

export default function MeerkatAvatar({
  state = "idle",
  size = 56,
  label,
  trackCursor = false,
}: {
  state?: MeerkatState;
  size?: number;
  label?: string;
  trackCursor?: boolean;
}) {
  const reduce = useReducedMotion();
  const clip = useId().replace(/:/g, "");
  const ref = useRef<HTMLDivElement>(null);
  const [blink, setBlink] = useState(false);
  const [look, setLook] = useState({ x: 0, y: 0 });

  useEffect(() => {
    if (reduce || state === "running") return;
    let timer = 0;
    const schedule = () => {
      timer = window.setTimeout(() => {
        setBlink(true);
        window.setTimeout(() => setBlink(false), 120);
        schedule();
      }, 3000 + Math.random() * 3000);
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, [reduce, state]);

  useEffect(() => {
    if (reduce || !(trackCursor || state === "attentive")) {
      setLook({ x: 0, y: 0 });
      return;
    }
    const onMove = (event: MouseEvent) => {
      const box = ref.current?.getBoundingClientRect();
      if (!box) return;
      const dx = event.clientX - (box.left + box.width / 2);
      const dy = event.clientY - (box.top + box.height / 2);
      const distance = Math.hypot(dx, dy) || 1;
      setLook({ x: (dx / distance) * 3, y: (dy / distance) * 3 });
    };
    window.addEventListener("mousemove", onMove);
    return () => window.removeEventListener("mousemove", onMove);
  }, [reduce, trackCursor, state]);

  const scale = size / 387;
  const bodyAnimation = reduce
    ? {}
    : state === "running"
      ? { y: [0, -3, 0, -2, 0], rotate: [-4, 3, -4], x: [0, 1.5, 0, -1.5, 0] }
      : state === "thinking"
        ? { rotate: 7 }
        : state === "idle" || state === "attentive"
          ? { y: [0, -2, 0] }
          : state === "success"
            ? { scale: [1, 1.08, 1] }
            : state === "alert" || state === "failed"
              ? { x: [0, -2, 2, -1, 0] }
              : state === "streaming"
                ? { y: [0, -1, 0] }
                : {};
  const bodyTransition = reduce
    ? { duration: 0 }
    : state === "running"
      ? { duration: 0.42, repeat: Infinity, ease: "easeInOut" as const }
      : state === "idle" || state === "attentive"
        ? { duration: 3.2, repeat: Infinity, ease: "easeInOut" as const }
        : state === "streaming"
          ? { duration: 0.5, repeat: Infinity, ease: "easeInOut" as const }
          : state === "alert" || state === "failed"
            ? { duration: 0.45 }
            : state === "success"
              ? { duration: 0.6, ease: "easeOut" as const }
              : { type: "spring" as const, stiffness: 300, damping: 22 };

  const eyeOffset = (() => {
    if (state === "thinking") return { x: look.x, y: -2 + look.y };
    if (state === "alert" || state === "failed") return { x: 0, y: 0 };
    return look;
  })();

  const pupilScaleY = blink ? 0.1 : state === "success" ? 0.55 : state === "alert" || state === "failed" ? 1.18 : 1;
  const scan = state === "running" && !reduce;

  return (
    <div
      ref={ref}
      className="relative inline-flex shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
      role="img"
      aria-label={`${label ? `${label}: ` : "MeriGuard meerkat: "}${STATE_LABEL[state]}`}
      title={STATE_LABEL[state]}
    >
      {state === "running" && !reduce && (
        <span className="pointer-events-none absolute inset-y-0 -left-2 flex flex-col justify-center gap-1" aria-hidden="true">
          {[0, 1, 2].map((index) => (
            <motion.span
              key={index}
              className="block h-[2px] rounded-full bg-[#f2a33a]/70"
              style={{ width: 6 + index * 3 }}
              animate={{ opacity: [0, 1, 0], x: [4, -4] }}
              transition={{ duration: 0.6, repeat: Infinity, delay: index * 0.15 }}
            />
          ))}
        </span>
      )}
      <motion.div className="relative" style={{ width: size, height: size }} animate={bodyAnimation} transition={bodyTransition}>
        <img src="/meriguard-meerkat.png" alt="" width={size} height={size} className="block h-full w-full object-contain" draggable={false} />
        <svg
          className="pointer-events-none absolute inset-0 h-full w-full"
          viewBox="0 0 387 387"
          aria-hidden="true"
        >
          <defs>
            {EYES.map((eye, index) => (
              <clipPath key={index} id={`${clip}-eye-${index}`}>
                <ellipse cx={eye.cx} cy={eye.cy} rx={17} ry={19} />
              </clipPath>
            ))}
          </defs>
          {EYES.map((eye, index) => {
            const direction = index === 0 ? 1 : -1;
            return (
              <g key={index} clipPath={`url(#${clip}-eye-${index})`}>
                {state === "success" ? (
                  <motion.path
                    d={`M ${eye.cx - 11} ${eye.cy + 5} Q ${eye.cx} ${eye.cy - 10} ${eye.cx + 11} ${eye.cy + 5}`}
                    fill="none"
                    stroke="#f2a33a"
                    strokeWidth={5}
                    strokeLinecap="round"
                    initial={reduce ? false : { pathLength: 0 }}
                    animate={{ pathLength: 1 }}
                    transition={{ duration: 0.3 }}
                    style={{ paintOrder: "stroke" }}
                  />
                ) : null}
                {state !== "success" && (
                  <motion.g
                    animate={
                      scan
                        ? { x: [-7, 7, -7], y: 0 }
                        : state === "streaming" && !reduce
                          ? { scaleY: [0.85, 1.15, 0.85], x: eyeOffset.x * (1 / scale) * 0.35, y: eyeOffset.y }
                          : { x: eyeOffset.x * (1 / scale) * 0.35, y: eyeOffset.y * (1 / scale) * 0.35, scaleY: pupilScaleY }
                    }
                    transition={
                      scan
                        ? { duration: 0.7, repeat: Infinity, ease: "easeInOut" }
                        : state === "streaming" && !reduce
                          ? { duration: 0.45, repeat: Infinity }
                          : { type: "spring", stiffness: 300, damping: 22 }
                    }
                    style={{ originX: `${eye.cx}px`, originY: `${eye.cy}px` }}
                  >
                    <ellipse cx={eye.cx} cy={eye.cy} rx={state === "alert" || state === "failed" ? 19 : 17} ry={19} fill="#04121a" opacity={state === "running" ? 0.92 : 0} />
                    {(state === "running" || Math.abs(eyeOffset.x) + Math.abs(eyeOffset.y) > 0 || state === "thinking" || state === "alert" || state === "failed") && (
                      <>
                        <circle cx={eye.cx} cy={eye.cy} r={state === "alert" || state === "failed" ? 12 : 11} fill="#f2a33a" />
                        <circle cx={eye.cx + direction} cy={eye.cy} r={6} fill="#04121a" />
                        <circle cx={eye.cx + 4} cy={eye.cy - 5} r={2.6} fill="#ffffff" />
                      </>
                    )}
                  </motion.g>
                )}
                {state === "success" && <rect x={eye.cx - 20} y={eye.cy - 22} width={40} height={44} fill="#f2a33a" opacity={0} />}
                {blink && <rect x={eye.cx - 22} y={eye.cy - 24} width={44} height={48} fill="#f2a33a" />}
                {state === "skipped" && <rect x={eye.cx - 22} y={eye.cy - 24} width={44} height={26} fill="#d98b2b" />}
              </g>
            );
          })}
          {state === "success" &&
            EYES.map((eye, index) => (
              <ellipse key={`cover-${index}`} cx={eye.cx} cy={eye.cy + 6} rx={15} ry={9} fill="#f2a33a" opacity={0} />
            ))}
        </svg>
      </motion.div>
    </div>
  );
}
