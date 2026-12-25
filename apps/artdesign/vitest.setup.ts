// jsdom has no EventSource, and every screen's header listens to the Tower's state (#1339). This one
// never says anything. A test that needs the Tower to speak puts its own in place.
class SilentEventSource {
  onmessage: unknown = null;
  onerror: unknown = null;
  close() {}
}
globalThis.EventSource ??= SilentEventSource as unknown as typeof EventSource;
