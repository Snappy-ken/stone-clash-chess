import { describe, it, expect, vi, afterEach } from 'vitest';
import { Timeline } from '../src/cinema/Timeline.js';
import { MovePlayer } from '../src/cinema/MovePlayer.js';
import { linear } from '../src/cinema/easing.js';
import { playFor, settle } from './helpers/frames.js';

describe('Timeline (await-able animation)', () => {
  it('runs a tween for its duration, starting at 0 and ending exactly at 1', async () => {
    const timeline = new Timeline();
    const seen = [];
    let done = false;
    timeline.tween(0.5, (k) => seen.push(k), linear).then(() => (done = true));
    expect(seen).toEqual([0]); // the start position is drawn straight away

    await playFor(timeline, 0.25);
    expect(done).toBe(false);
    expect(seen.at(-1)).toBeCloseTo(0.5, 1);

    await playFor(timeline, 0.3);
    expect(done).toBe(true);
    expect(seen.at(-1)).toBe(1);
    expect(timeline.active).toBe(false);
  });

  it('awaiting tweens plays them one after another', async () => {
    const timeline = new Timeline();
    const log = [];
    const script = (async () => {
      await timeline.tween(0.2, () => {});
      log.push('first');
      await timeline.tween(0.2, () => {});
      log.push('second');
    })();
    await playFor(timeline, 0.25);
    expect(log).toEqual(['first']);
    await playFor(timeline, 0.25);
    expect(log).toEqual(['first', 'second']);
    await script;
  });

  it('speed 2 plays twice as fast', async () => {
    const timeline = new Timeline();
    timeline.speed = 2;
    let done = false;
    timeline.tween(1, () => {}).then(() => (done = true));
    await playFor(timeline, 0.45);
    expect(done).toBe(false);
    await playFor(timeline, 0.1);
    expect(done).toBe(true);
  });

  it('skip() jumps to the end, and later tweens finish at once until endSkip()', async () => {
    const timeline = new Timeline();
    const values = [];
    const script = (async () => {
      await timeline.tween(1, (k) => values.push(['a', k]), linear);
      await timeline.wait(5);
      await timeline.tween(1, (k) => values.push(['b', k]), linear);
    })();
    await playFor(timeline, 0.1);
    timeline.skip();
    await script; // no more frames needed
    expect(values.filter(([name]) => name === 'a').at(-1)).toEqual(['a', 1]);
    expect(values.at(-1)).toEqual(['b', 1]);

    timeline.endSkip();
    let done = false;
    timeline.tween(0.5, () => {}).then(() => (done = true));
    await settle();
    expect(done).toBe(false); // back to normal speed
  });

  it('a tween that crashes rejects, and the others keep going', async () => {
    const timeline = new Timeline();
    const broken = timeline
      .tween(0.2, (k) => {
        if (k > 0.5) throw new Error('boom');
      }, linear)
      .catch((err) => err.message);
    let fineDone = false;
    timeline.tween(0.2, () => {}).then(() => (fineDone = true));
    await playFor(timeline, 0.3);
    expect(await broken).toBe('boom');
    expect(fineDone).toBe(true);
  });
});

describe('Timeline slow motion', () => {
  it('slows time down, easing in and out, and ends by itself after that much REAL time', async () => {
    const timeline = new Timeline();
    let done = false;
    timeline.tween(1, () => {}).then(() => (done = true));
    timeline.slowMotion(0.25, 0.8);
    expect(timeline.timeScale).toBe(1); // it eases in...
    await playFor(timeline, 0.4);
    expect(timeline.timeScale).toBeCloseTo(0.25); // ...to a quarter speed in the middle...
    await playFor(timeline, 0.45);
    expect(timeline.timeScale).toBe(1); // ...and is over after 0.8 s of real time
    expect(done).toBe(false); // the 1 s tween has had well under 1 s so far
    await playFor(timeline, 0.75);
    expect(done).toBe(true);
  });

  it('is shorter at a faster animation speed', async () => {
    const timeline = new Timeline();
    timeline.speed = 2;
    timeline.slowMotion(0.25, 0.8);
    await playFor(timeline, 0.2);
    expect(timeline.timeScale).toBeLessThan(0.5);
    await playFor(timeline, 0.25);
    expect(timeline.timeScale).toBe(1); // 0.8 s at 2x = 0.4 s
  });

  it('Skip cancels it, and none starts while skipping', async () => {
    const timeline = new Timeline();
    timeline.slowMotion(0.25, 1);
    await playFor(timeline, 0.3);
    expect(timeline.timeScale).toBeLessThan(1);
    timeline.skip();
    expect(timeline.timeScale).toBe(1);
    timeline.slowMotion(0.25, 1);
    expect(timeline.timeScale).toBe(1);
    timeline.endSkip();
  });
});

describe('MovePlayer (one animation at a time)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('plays queued animations in order and reports busy / idle', async () => {
    const timeline = new Timeline();
    const player = new MovePlayer(timeline);
    const busy = [];
    player.on('busy', (b) => busy.push(b));
    const log = [];
    const job = (name) => async () => {
      log.push(`${name} starts`);
      await timeline.tween(0.2, () => {});
      log.push(`${name} ends`);
    };

    player.play(job('A'));
    player.play(job('B'));
    expect(busy).toEqual([true]);
    expect(log).toEqual(['A starts']); // B waits its turn

    await playFor(timeline, 0.25);
    expect(log).toEqual(['A starts', 'A ends', 'B starts']);

    await playFor(timeline, 0.25);
    expect(log).toEqual(['A starts', 'A ends', 'B starts', 'B ends']);
    expect(busy).toEqual([true, false]);
    expect(player.busy).toBe(false);
  });

  it('skip() finishes everything queued at once, then plays normally again', async () => {
    const timeline = new Timeline();
    const player = new MovePlayer(timeline);
    const log = [];
    player.play(async () => {
      await timeline.tween(1, () => {});
      await timeline.tween(1, () => {});
      log.push('A done');
    });
    player.play(async () => {
      await timeline.tween(1, () => {});
      log.push('B done');
    });
    player.skip();
    await player.idle();
    expect(log).toEqual(['A done', 'B done']);
    expect(timeline.skipping).toBe(false);
  });

  it('a crashing animation is reported, and the next one still plays', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const timeline = new Timeline();
    const player = new MovePlayer(timeline);
    const errors = [];
    player.on('error', (err) => errors.push(err.message));
    const log = [];
    player.play(async () => {
      throw new Error('oops');
    });
    player.play(async () => {
      log.push('next one played');
    });
    await player.idle();
    expect(errors).toEqual(['oops']);
    expect(log).toEqual(['next one played']);
    expect(player.busy).toBe(false);
  });
});
