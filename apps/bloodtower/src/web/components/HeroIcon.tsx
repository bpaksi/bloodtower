/** The hooded hero as the mockups draw it in a hero row (`_style-base/icons.svg`, `#i-hero`). */
export function HeroIcon() {
  return (
    <svg
      className="bt-hero-icon"
      viewBox="0 0 24 24"
      width="32"
      height="32"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M8 8.5a4 4 0 0 1 8 0v1.3H8Z" />
      <path d="M8 9.8v2.2c0 2.2 1.8 3.6 4 3.6s4-1.4 4-3.6V9.8" />
      <path d="M12 9.8v3.4" />
      <path d="M4.5 22c.6-3.7 3.4-6 7.5-6s6.9 2.3 7.5 6" />
      <path strokeWidth=".8" opacity=".75" d="M7 19.5l1.5 1.5M9 18l2.5 2.5M15 18.2l2 2" />
      <path d="M12 2.5v2" />
    </svg>
  );
}
