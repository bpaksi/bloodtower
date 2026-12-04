import type { ReactNode } from "react";

/** The mockup's tower mark, as the board draws it. */
export function TowerMark() {
  return (
    <div className="bt-tower-band" role="img" aria-label="The Tower">
      <svg viewBox="0 0 30 40" width="45" height="60" aria-hidden="true">
        <path d="M15 1 L18 10 L12 10 Z" fill="#2a2420" stroke="#c9a85a" strokeWidth="0.8" />
        <circle cx="15" cy="6.5" r="1.3" fill="#d4543a" />
        <path d="M10 13 L20 13 L22 37 L8 37 Z" fill="#1f1b18" stroke="#c9a85a" strokeWidth="0.9" />
        <path
          d="M13 37 v-4 a2 2 0 0 1 4 0 v4 Z"
          fill="#0e0c0a"
          stroke="#c9a85a"
          strokeWidth="0.6"
        />
      </svg>
    </div>
  );
}

/** The tower as the C4 mockups draw it on a fight screen and in the Tomb: crenels and windows. */
export function FightTowerMark() {
  return (
    <div className="bt-tower-band" role="img" aria-label="The Tower">
      <svg viewBox="0 0 30 40" width="45" height="60" aria-hidden="true">
        <path d="M15 1 L18 10 L12 10 Z" fill="#2a2420" stroke="#c9a85a" strokeWidth="0.8" />
        <circle cx="15" cy="6.5" r="1.3" fill="#d4543a" />
        <path
          d="M9 10 h12 v3 h-1.5 v-1.5 h-1.5 v1.5 h-1.5 v-1.5 h-1.5 v1.5 h-1.5 v-1.5 h-1.5 v1.5 h-1.5 v-1.5 h-1.5 v1.5 H9 Z"
          fill="#2a2420"
          stroke="#c9a85a"
          strokeWidth="0.7"
        />
        <path d="M10 13 L20 13 L22 37 L8 37 Z" fill="#1f1b18" stroke="#c9a85a" strokeWidth="0.9" />
        <rect x="14.2" y="17" width="1.6" height="4" rx="0.8" fill="#d4543a" />
        <rect x="12.4" y="25" width="1.4" height="3.2" rx="0.7" fill="#8a1e14" />
        <rect x="16.2" y="25" width="1.4" height="3.2" rx="0.7" fill="#8a1e14" />
        <path
          d="M13 37 v-4 a2 2 0 0 1 4 0 v4 Z"
          fill="#0e0c0a"
          stroke="#c9a85a"
          strokeWidth="0.6"
        />
        <line x1="4" y1="37.5" x2="26" y2="37.5" stroke="#c9a85a" strokeWidth="0.8" />
      </svg>
    </div>
  );
}

/**
 * C4/14, C4/12: the head of an iPad screen drawn as a page: the step's name, the tower, the title.
 * `children` replaces the plain title where a screen needs its own heading element.
 */
export function FightHeading({
  label,
  title,
  children,
}: {
  label: string;
  title?: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 text-center" data-fight-heading="">
      <p className="bt-label" data-fight-label="">
        {label}
      </p>
      <FightTowerMark />
      {children ?? (
        <p className="bt-title" data-fight-title="">
          {title}
        </p>
      )}
    </div>
  );
}
