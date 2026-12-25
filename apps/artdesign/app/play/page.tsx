// One beat alone in a window, for a TV (#1339). The desk opens it.
import { PlayWindow } from "../../components/play/PlayWindow.tsx";
import { beatsOf } from "../../lib/beats.ts";
import { errorText, GfError } from "../../lib/errors.ts";
import { loadConfig } from "../../lib/server/config.ts";
import { openWorkspace } from "../../lib/server/packs.ts";
import { markStandIns } from "../../lib/server/stand-in.ts";

export const dynamic = "force-dynamic";
export const metadata = { title: "Artdesign: the beat" };

type Search = Promise<Record<string, string | string[] | undefined>>;
const one = (value: string | string[] | undefined): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;

export default async function Page({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  try {
    const ws = await openWorkspace(loadConfig(), one(params.pack));
    const { rows } = await markStandIns(ws);
    const id = one(params.beat);
    const beat = beatsOf({
      rows,
      bindings: ws.active.bindings,
      pack: ws.active.raw,
      base: ws.base.raw,
    })
      .flatMap((group) => group.beats)
      .find((item) => item.id === id);
    const binding = ws.active.bindings.find((item) => item.id === id);
    if (!beat || !binding) throw new GfError("GF_ROW_UNKNOWN", `This pack has no beat "${id}".`);
    return (
      <PlayWindow
        packId={ws.active.id}
        title={beat.title}
        variant={beat.variants[Number(one(params.variant) ?? 0)] ?? null}
        refs={binding.refs}
        rows={rows}
        anchors={{ ...ws.base.authoring.anchors, ...ws.active.authoring.anchors }}
        copy={one(params.copy) ?? null}
      />
    );
  } catch (error) {
    const code = error instanceof GfError ? error.code : "GF_INTERNAL";
    console.error(`[${code}] full-screen Play: ${errorText(error)}`);
    return (
      <main className="play-window">
        <p role="alert">
          {errorText(error)} ({code})
        </p>
      </main>
    );
  }
}
