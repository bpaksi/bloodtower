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

/** C4/14: the head of an iPad screen that offers Fight: the step's name, the tower, the title. */
export function FightHeading({ label, title }: { label: string; title: string }) {
  return (
    <div className="flex flex-col items-center gap-2 text-center" data-fight-heading="">
      <p className="bt-label" data-fight-label="">
        {label}
      </p>
      <TowerMark />
      <p className="bt-title text-3xl" data-fight-title="">
        {title}
      </p>
    </div>
  );
}
