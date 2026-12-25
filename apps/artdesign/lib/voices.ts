// The voices Google's speech model comes with (#1303), and what Google calls each. Read from its speech
// documentation on 2026-12-24. Pure.
export const VOICES: Readonly<Record<string, string>> = {
  Achernar: "soft",
  Achird: "friendly",
  Algenib: "gravelly",
  Algieba: "smooth",
  Alnilam: "firm",
  Aoede: "breezy",
  Autonoe: "bright",
  Callirrhoe: "easy-going",
  Charon: "informative",
  Despina: "smooth",
  Enceladus: "breathy",
  Erinome: "clear",
  Fenrir: "excitable",
  Gacrux: "mature",
  Iapetus: "clear",
  Kore: "firm",
  Laomedeia: "upbeat",
  Leda: "youthful",
  Orus: "firm",
  Puck: "upbeat",
  Pulcherrima: "forward",
  Rasalgethi: "informative",
  Sadachbia: "lively",
  Sadaltager: "knowledgeable",
  Schedar: "even",
  Sulafat: "warm",
  Umbriel: "easy-going",
  Vindemiatrix: "gentle",
  Zephyr: "bright",
  Zubenelgenubi: "casual",
};

/** The voice the Loremaster has always had, for a pack that says nothing about them. */
export const LOREMASTER_VOICE = "Charon";

/** What can be put in the words as they are spoken, as the speech model reads them. */
export const SOUNDS_BETWEEN: readonly { name: string; mark: string }[] = [
  { name: "Pause", mark: "<short pause>" },
  { name: "Long pause", mark: "<long pause>" },
  { name: "Sigh", mark: "<sigh>" },
  { name: "Breath", mark: "<breath>" },
];

/** The voice named in words, such as a prompt. */
export const voiceIn = (text: string): string | undefined =>
  Object.keys(VOICES).find((name) => new RegExp(`\\b${name}\\b`).test(text));
