/**
 * A tiny event emitter (the "publish / subscribe" pattern).
 *
 *   const off = emitter.on('move', (info) => { ... });  // subscribe
 *   emitter.emit('move', info);                          // publish
 *   off();                                               // unsubscribe
 *
 * The GameController uses this so the 2D board, 3D scene and sound never
 * call each other directly: they only listen to the controller's events.
 */
export class Emitter {
  #listeners = new Map(); // event name -> Set of callback functions

  on(event, callback) {
    if (!this.#listeners.has(event)) this.#listeners.set(event, new Set());
    this.#listeners.get(event).add(callback);
    return () => this.off(event, callback);
  }

  off(event, callback) {
    this.#listeners.get(event)?.delete(callback);
  }

  emit(event, payload) {
    const set = this.#listeners.get(event);
    if (!set) return;
    // Copy first, so a listener that unsubscribes itself doesn't break the loop.
    for (const callback of [...set]) {
      try {
        callback(payload);
      } catch (err) {
        // One broken listener (say, the sound) must not stop the others
        // (say, the 2D board) from hearing about the move.
        console.error(`[Emitter] listener for "${event}" failed:`, err);
      }
    }
  }
}
