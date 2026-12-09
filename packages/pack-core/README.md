# `@dark-tower/pack-core`

The pack-v3 contract: Zod schemas and TypeScript types for both pack forms.

- **Source Pack** (`sourcePackSchema`): the authoring format. A `base` pack stands alone; a `story` pack `extends` one base and changes its entries with `replace`, `extend` or `suppress` overrides (`overrideSchema`, `applyOverride`).
- **Compiled Runtime Pack** (`runtimePackSchema`): the fast-load format. Flat, with authoring-only text (character `profile`, asset `prompt`/`lore`) removed and media as relative file paths.

Content: first-class characters (`profile`, `voice` with mood modifiers, `presentation` with a `default` and per-mood partial slots; `resolvePresentation` merges them), a four-node asset graph (`atomic`, `pool`, `composite`, `chain`), and board and quest schemas with terrain, random placement and character bosses.

```ts
import { runtimePackSchema, sourcePackSchema } from "@dark-tower/pack-core";

const pack = sourcePackSchema.parse(json);
```

No I/O. Base and runtime packs reject references that do not resolve; a story pack's references may point into its base, so the compiler checks those.
