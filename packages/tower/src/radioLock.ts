// One program at a time holds the Tower (#1339). A connected Tower stops answering, so a second program
// would only hear "not found". A listening port says who has it: the system lets go of the port the
// moment its program ends, also after a crash, so no lock is ever left behind.

import { connect, createServer, type Socket } from "node:net";

/** Below 32768, so that no outgoing connection is given it by chance. */
export const RADIO_LOCK_PORT = 24817;
const HOST = "127.0.0.1";
const GREETING = /^dark-tower-lock 1 ([\w .-]{1,40})\n$/;
/** How long the program that has the port may take to say who it is. */
const ANSWER_MS = 1_000;

/** Another program has the Tower. `holder` is undefined when it did not say who it is. */
export class RadioHeldError extends Error {
  readonly holder: string | undefined;

  constructor(holder: string | undefined, port: number) {
    super(
      holder === undefined
        ? `Another program is using port ${port}, which guards the Tower.`
        : `${holder} has the Tower.`,
    );
    this.name = "RadioHeldError";
    this.holder = holder;
  }
}

export interface HeldRadio {
  /** Lets go. Calling it again does nothing. */
  release: () => Promise<void>;
}
export interface RadioLock {
  /** Rejects with a `RadioHeldError` when another program has it. */
  take: () => Promise<HeldRadio>;
}

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code;

const listen = (program: string, port: number) =>
  new Promise<HeldRadio>((resolve, reject) => {
    const visitors = new Set<Socket>();
    const server = createServer((socket) => {
      visitors.add(socket);
      socket.on("close", () => visitors.delete(socket));
      // A visitor that leaves before it has read the name has lost nothing.
      socket.on("error", () => socket.destroy());
      socket.end(`dark-tower-lock 1 ${program}\n`);
    });
    server.once("error", reject);
    server.listen({ port, host: HOST, exclusive: true }, () => {
      // It must not keep a program alive that has nothing else to do.
      server.unref();
      let closing: Promise<void> | undefined;
      resolve({
        release: () => {
          closing ??= new Promise((done) => {
            server.close(() => done());
            for (const socket of visitors) socket.destroy();
          });
          return closing;
        },
      });
    });
  });

/** Who has the port: a name, nothing known, or nobody any more. */
const ask = (port: number) =>
  new Promise<{ holder: string | undefined } | "free">((resolve) => {
    let said = "";
    const socket = connect({ port, host: HOST });
    const end = (answer: { holder: string | undefined } | "free") => {
      clearTimeout(late);
      socket.destroy();
      resolve(answer);
    };
    const told = () => end({ holder: GREETING.exec(said)?.[1] });
    const late = setTimeout(told, ANSWER_MS);
    socket.setEncoding("utf8");
    socket.on("data", (text: string) => {
      said += text;
      if (said.length > 100) told();
    });
    socket.on("end", told);
    socket.on("error", (error) => (codeOf(error) === "ECONNREFUSED" ? end("free") : told()));
  });

export function createRadioLock(options: { program: string; port?: number }): RadioLock {
  const { program, port = RADIO_LOCK_PORT } = options;
  if (!GREETING.test(`dark-tower-lock 1 ${program}\n`))
    throw new Error(`"${program}" is not a name for the Tower's lock.`);
  return {
    take: async () => {
      for (let look = 0; ; look += 1) {
        try {
          return await listen(program, port);
        } catch (error) {
          if (codeOf(error) !== "EADDRINUSE") throw error;
          const answer = await ask(port);
          // It was let go between the two looks. One more try, and then it is somebody's.
          if (answer === "free" && look === 0) continue;
          throw new RadioHeldError(answer === "free" ? undefined : answer.holder, port);
        }
      }
    },
  };
}
