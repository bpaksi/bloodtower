// The session over the library's real Node adapter and a fake radio, for what the mock tower cannot
// do: a Bluetooth call that never answers, and one peripheral object reused between connections
// (#1507). The fake answers like noble on macOS.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { IBluetoothAdapter } from "ultimatedarktower";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONNECT_LIMIT_MS, createTowerSession, RELEASE_LIMIT_MS } from "./session.ts";

// The package does not export its Node adapter, so it is loaded from beside the entry file.
const require = createRequire(import.meta.url);
const library = dirname(require.resolve("ultimatedarktower"));
const { NodeBluetoothAdapter } = require(join(library, "adapters/NodeBluetoothAdapter.js")) as {
  NodeBluetoothAdapter: new (noble: unknown) => IBluetoothAdapter;
};
const uuids = require(join(library, "udtConstants.js")) as {
  UART_TX_CHARACTERISTIC_UUID: string;
  UART_RX_CHARACTERISTIC_UUID: string;
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
/**
 * Runs one call to its end. The clock moves only as far as letting go can take: after 30 s of
 * silence the library takes the fake Tower for gone.
 */
const settled = async (call: Promise<void>, ms = 2 * RELEASE_LIMIT_MS + 100) => {
  await advance(ms);
  await call;
};

const radio = () => {
  const calls: string[] = [];
  const unanswered: Array<() => void> = [];
  const fake = {
    calls,
    answers: true,
    locked: false,
    /** Set to leave a disconnect asked for but not yet heard of. */
    lingers: false,
    /** Set to hold up the read of the Tower's device information. */
    information: undefined as Promise<Buffer> | undefined,
  };
  const dataListeners = new Set<unknown>();
  let onDrop = () => {};
  const characteristic = (uuid: string) => ({
    uuid: uuid.toLowerCase().replaceAll("-", ""),
    on: (_event: string, listener: unknown) => {
      dataListeners.add(listener);
    },
    removeListener: (_event: string, listener: unknown) => {
      dataListeners.delete(listener);
    },
    subscribeAsync: async () => {},
    writeAsync: async () => {},
    unsubscribeAsync: () => {
      calls.push("unsubscribe");
      return fake.answers
        ? Promise.resolve()
        : new Promise<void>((resolve) => unanswered.push(resolve));
    },
    readAsync: () => fake.information ?? Promise.resolve(Buffer.from("fake")),
  });
  // noble hands out the same object for the same Tower, so an old adapter and a new one share it.
  const peripheral = {
    state: "disconnected",
    advertisement: { localName: "ReturnToDarkTower" },
    once: (_event: string, listener: () => void) => {
      onDrop = listener;
    },
    removeListener: () => {},
    connectAsync: async () => {
      peripheral.state = "connected";
    },
    disconnectAsync: async () => {
      calls.push("disconnect");
      if (fake.lingers) {
        // As noble does: the state moves at once, and the answer comes with the binding's event.
        peripheral.state = "disconnecting";
        await new Promise<void>((resolve) => unanswered.push(resolve));
      }
      peripheral.state = "disconnected";
    },
    discoverAllServicesAndCharacteristicsAsync: async () => ({
      characteristics: [
        characteristic(uuids.UART_TX_CHARACTERISTIC_UUID),
        characteristic(uuids.UART_RX_CHARACTERISTIC_UUID),
        characteristic("2a29"),
      ],
    }),
  };
  let discover: (found: unknown) => void = () => {};
  const noble = {
    waitForPoweredOnAsync: async () => {},
    on: (event: string, listener: (found: unknown) => void) => {
      if (event === "discover") discover = listener;
    },
    removeListener: () => {},
    stopScanning: () => {},
    startScanning: () => {
      setTimeout(() => discover(peripheral), 1);
    },
  };
  const session = createTowerSession({
    createAdapter: () => new NodeBluetoothAdapter(noble),
    lock: {
      take: async () => {
        fake.locked = true;
        return {
          release: async () => {
            fake.locked = false;
          },
        };
      },
    },
  });
  return Object.assign(fake, {
    session,
    peripheral,
    dataListeners,
    /** The link goes, and nothing sent to the Tower is answered from here on. */
    drop: () => {
      peripheral.state = "disconnected";
      fake.answers = false;
      onDrop();
    },
    /** Every call that was waiting for the Tower gets its answer. */
    answer: async () => {
      fake.answers = true;
      for (const resolve of unanswered.splice(0)) resolve();
      await advance(100);
    },
  });
};

const timeouts = (session: ReturnType<typeof createTowerSession>) =>
  session.events
    .events()
    .flatMap((event) =>
      event.kind === "lifecycle" && event.name.endsWith(":timeout") ? [event.name] : [],
    );

describe("tower session: a lost link (#1507)", () => {
  it("sends the lost Tower nothing, so no late reply can cut the next connection", async () => {
    const tower = radio();
    await settled(tower.session.connect());
    tower.drop();
    tower.answers = true;
    await settled(tower.session.reconnect());
    await tower.answer();

    expect(tower.calls).toEqual([]);
    expect(timeouts(tower.session)).toEqual([]);
    expect(tower.dataListeners.size).toBe(1);
    expect(tower.session.status().state).toBe("connected");
    expect(tower.peripheral.state).toBe("connected");
    await settled(tower.session.close());
  });
});

describe("tower session: letting go of a live link hangs (#1507)", () => {
  it("keeps the Tower, says so and refuses to connect until the call ends", async () => {
    const tower = radio();
    await settled(tower.session.connect());
    tower.answers = false;
    await settled(tower.session.disconnect());

    expect(tower.session.status()).toMatchObject({
      state: "error",
      error: { message: "The tower did not let go of the last connection." },
    });
    expect(tower.locked).toBe(true);
    await settled(tower.session.connect());
    expect(tower.session.status().state).toBe("error");

    await tower.answer();
    expect(tower.locked).toBe(false);
    await settled(tower.session.connect());
    expect(tower.session.status().state).toBe("connected");
    await settled(tower.session.close());
  });

  it("keeps the Tower while a disconnect is still to be heard of", async () => {
    const tower = radio();
    await settled(tower.session.connect());
    tower.lingers = true;
    await settled(tower.session.disconnect());

    expect(tower.session.status().state).toBe("error");
    expect(tower.locked).toBe(true);
    await settled(tower.session.connect());
    expect(tower.session.status().state).toBe("error");

    tower.lingers = false;
    await tower.answer();
    expect(tower.locked).toBe(false);
    await settled(tower.session.connect());
    expect(tower.session.status().state).toBe("connected");
    expect(tower.peripheral.state).toBe("connected");
    await settled(tower.session.close());
  });

  it("keeps the Tower when closing", async () => {
    const tower = radio();
    await settled(tower.session.connect());
    tower.answers = false;
    await settled(tower.session.close());
    expect(tower.locked).toBe(true);
    await tower.answer();
    expect(tower.locked).toBe(false);
  });
});

describe("tower session: a connect that is given up (#1507)", () => {
  it("leaves no timer running once it ends", async () => {
    const tower = radio();
    let free: (value: Buffer) => void = () => {};
    tower.information = new Promise((resolve) => {
      free = resolve;
    });
    await settled(tower.session.connect(), CONNECT_LIMIT_MS + 100);
    expect(tower.session.status().state).toBe("error");
    expect(tower.locked).toBe(true);

    free(Buffer.from("fake"));
    await advance(1_000);
    await settled(tower.session.close());

    expect(tower.locked).toBe(false);
    expect(tower.peripheral.state).toBe("disconnected");
    expect(vi.getTimerCount()).toBe(0);
  });
});
