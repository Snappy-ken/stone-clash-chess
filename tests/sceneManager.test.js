import { describe, it, expect } from 'vitest';
import { SceneManager } from '../src/scene3d/SceneManager.js';
import { MovePlayer } from '../src/cinema/MovePlayer.js';
import { Timeline } from '../src/cinema/Timeline.js';
import { playFor, settle } from './helpers/frames.js';

/**
 * Stand-ins for the 3D view (there is no WebGL in tests). Each one has a real
 * MovePlayer, and a stage that reports frame times like Stage3D.onFrameTime().
 * `failAt`: building at this level fails (like a device without WebGL).
 */
function fakeViews({ failAt } = {}) {
  const log = [];
  const views = [];
  async function build(level) {
    log.push(`build ${level}`);
    await settle(); // building takes a while
    if (level === failAt) throw new Error('no WebGL');
    const timeline = new Timeline();
    const frameListeners = new Set();
    const view = {
      level,
      timeline,
      player: new MovePlayer(timeline),
      stage: {
        onFrameTime(fn) {
          frameListeners.add(fn);
          return () => frameListeners.delete(fn);
        },
      },
      /** Draw `seconds` of frames, each one taking `frame` seconds. */
      run(frame, seconds) {
        for (let t = 0; t < seconds; t += frame) {
          for (const fn of [...frameListeners]) fn(frame);
        }
      },
      async dispose() {
        view.player.skip();
        await view.player.idle();
        log.push(`dispose ${level}`);
      },
    };
    views.push(view);
    return view;
  }
  return { build, log, views };
}

/** A SceneManager that writes down everything it tells the page. */
function managerFor(fakes) {
  const events = [];
  const manager = new SceneManager({
    build: fakes.build,
    onStart: (view, level) => events.push(`start ${level}`),
    onStop: (view) => events.push(`stop ${view.level}`),
    onAutoDrop: (level) => events.push(`auto drop to ${level}`),
    onError: (err) => events.push(`error: ${err.message}`),
  });
  return { manager, events };
}

/** Let waiting promises run until `done()` is true (or give up after a while). */
async function until(done, tries = 40) {
  for (let i = 0; i < tries && !done(); i++) await settle();
}

describe('SceneManager: one 3D view, at the chosen graphics quality', () => {
  it('builds the 3D view at the level asked for', async () => {
    const fakes = fakeViews();
    const { manager, events } = managerFor(fakes);
    await manager.show('medium');
    expect(events).toEqual(['start medium']);
    expect(manager.level).toBe('medium');
    expect(manager.view).toBe(fakes.views[0]);
  });

  it('another level: the old view is taken down first, then the new one is built', async () => {
    const fakes = fakeViews();
    const { manager, events } = managerFor(fakes);
    await manager.show('medium');
    await manager.show('high');
    expect(events).toEqual(['start medium', 'stop medium', 'start high']);
    expect(fakes.log).toEqual(['build medium', 'dispose medium', 'build high']);
    expect(manager.view).toBe(fakes.views[1]);
  });

  it('the same level again changes nothing', async () => {
    const fakes = fakeViews();
    const { manager } = managerFor(fakes);
    await manager.show('medium');
    await manager.show('medium');
    expect(fakes.log).toEqual(['build medium']);
  });

  it('levels picked while a view is still being built: only the newest is built next', async () => {
    const fakes = fakeViews();
    const { manager } = managerFor(fakes);
    manager.show('medium');
    manager.show('low');
    await manager.show('high');
    expect(fakes.log).toEqual(['build medium', 'dispose medium', 'build high']);
    expect(manager.level).toBe('high');
  });

  it("if the 3D view can't be built, it says so - and there is no view (the 2D board carries on)", async () => {
    const fakes = fakeViews({ failAt: 'high' });
    const { manager, events } = managerFor(fakes);
    await manager.show('high');
    expect(events).toEqual(['error: no WebGL']);
    expect(manager.view).toBeNull();
  });
});

describe('SceneManager: dropping a level when the frame rate stays low', () => {
  it('a level picked automatically drops one level if the frame rate stays low', async () => {
    const fakes = fakeViews();
    const { manager, events } = managerFor(fakes);
    await manager.show('high', { auto: true });
    fakes.views[0].run(1 / 20, 11); // 11 seconds at 20 fps
    await until(() => manager.level === 'medium');
    expect(events).toEqual(['start high', 'auto drop to medium', 'stop high', 'start medium']);
  });

  it('it waits until the move has finished playing', async () => {
    const fakes = fakeViews();
    const { manager } = managerFor(fakes);
    await manager.show('high', { auto: true });
    const [view] = fakes.views;
    view.player.play(() => view.timeline.wait(3)); // a move is playing
    view.run(1 / 20, 11);
    await until(() => false, 10);
    expect(manager.level).toBe('high'); // not in the middle of the move
    await playFor(view.timeline, 3.1); // the move ends
    await until(() => manager.level === 'medium');
    expect(manager.level).toBe('medium');
  });

  it('no automatic drop once the player has picked the level themselves', async () => {
    const fakes = fakeViews();
    const { manager } = managerFor(fakes);
    await manager.show('high');
    fakes.views[0].run(1 / 20, 30);
    await until(() => false, 10);
    expect(manager.level).toBe('high');
    expect(fakes.views).toHaveLength(1);
  });

  it('a level the player picks while a drop waits for the move wins', async () => {
    const fakes = fakeViews();
    const { manager, events } = managerFor(fakes);
    await manager.show('high', { auto: true });
    const [view] = fakes.views;
    view.player.play(() => view.timeline.wait(3));
    view.run(1 / 20, 11); // a drop is due, once the move ends...
    await manager.show('low'); // ...but the player picks Low (which cuts the move short)
    await until(() => false, 10);
    expect(manager.level).toBe('low');
    expect(events).not.toContain('auto drop to medium');
  });

  it('never drops below Low', async () => {
    const fakes = fakeViews();
    const { manager, events } = managerFor(fakes);
    await manager.show('low', { auto: true });
    fakes.views[0].run(1 / 20, 30);
    await until(() => false, 10);
    expect(manager.level).toBe('low');
    expect(events).toEqual(['start low']);
  });

  it('if a drop did not make it faster (something else holds the game down), it stops dropping', async () => {
    const fakes = fakeViews();
    const { manager } = managerFor(fakes);
    await manager.show('high', { auto: true });
    fakes.views[0].run(1 / 20, 11);
    await until(() => manager.level === 'medium');
    fakes.views[1].run(1 / 20, 40); // Medium: still 20 fps
    await until(() => false, 10);
    expect(manager.level).toBe('medium');
  });
});
