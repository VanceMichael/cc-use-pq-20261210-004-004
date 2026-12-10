import { asInteger, expect } from '../index/fields.js';
import type { Rate } from '../index/reel.js';
import type { ScreeningOrder, Window } from '../venue/contract.js';

/**
 * Whole-show time is measured in integer ticks.  One microsecond is 600 ticks,
 * the least common multiple of the supported frame rates (24, 25, 30).  Every
 * frame therefore lasts a whole number of ticks, so a changeover never lands on
 * a rounded or fractional time and cumulative timings cannot drift when a
 * program is split into several files.
 */
export const TICKS_PER_MICROSECOND = 600;
export const TICKS_PER_SECOND = 1_000_000 * TICKS_PER_MICROSECOND;
export const MAX_TICK = 0xffffffffffff;

export function windowRate(order: ScreeningOrder, window: Window): Rate {
  return window.rate ?? order.rate;
}

/** Integer ticks occupied by one frame at the given rate. Exact for 24/25/30. */
export function frameTicks(rate: Rate): number {
  return TICKS_PER_SECOND / rate;
}

export function ticksToMicroseconds(ticks: number): number {
  return Math.floor(ticks / TICKS_PER_MICROSECOND);
}

export interface TimelineSegment {
  window: string;
  ordinal: number;
  rate: Rate;
  first: number;
  last: number;
  /** Ticks elapsed from the show start to this segment's first frame. */
  startTick: number;
  /** Ticks elapsed from the show start to the frame just past this segment. */
  endTick: number;
  durationTicks: number;
  durationMicroseconds: number;
}

export interface Timeline {
  order: string;
  rates: Rate[];
  mixed: boolean;
  segments: TimelineSegment[];
  durationTicks: number;
  durationMicroseconds: number;
  /** Ticks at which the rate changes, i.e. every boundary between differing rates. */
  changeovers: { at: number; atMicroseconds: number; frame: number }[];
}

export function buildTimeline(order: ScreeningOrder): Timeline {
  let cursor = 0;
  const segments: TimelineSegment[] = [];
  const rates: Rate[] = [];
  const changeovers: Timeline['changeovers'] = [];
  order.windows.forEach((window, index) => {
    const rate = windowRate(order, window);
    if (!rates.includes(rate)) {
      rates.push(rate);
    }
    const startTick = cursor;
    const durationTicks = (window.last - window.first) * frameTicks(rate);
    cursor += durationTicks;
    expect(cursor <= MAX_TICK, 'limit', 'show timeline exceeds its time budget');
    segments.push({
      window: window.id,
      ordinal: index + 1,
      rate,
      first: window.first,
      last: window.last,
      startTick,
      endTick: cursor,
      durationTicks,
      durationMicroseconds: ticksToMicroseconds(durationTicks),
    });
    if (index > 0 && rate !== segments[index - 1]!.rate) {
      changeovers.push({ at: startTick, atMicroseconds: ticksToMicroseconds(startTick), frame: window.first });
    }
  });
  return {
    order: order.id,
    rates,
    mixed: rates.length > 1,
    segments,
    durationTicks: cursor,
    durationMicroseconds: ticksToMicroseconds(cursor),
    changeovers,
  };
}

/** Segment that owns the half-open tick instant [startTick, endTick). */
export function segmentAtTick(timeline: Timeline, tick: number): TimelineSegment {
  const found = timeline.segments.find(segment => tick >= segment.startTick && tick < segment.endTick);
  expect(found, 'field', 'time is outside the screening timeline');
  return found!;
}

export interface TimedPoint {
  tick: number;
  microseconds: number;
  frame: number;
  window: string;
  rate: Rate;
  offsetTick: number;
}

/** Convert a whole-show tick into the frame projected at that instant. */
export function locateAtTick(timeline: Timeline, tick: number): TimedPoint {
  asInteger(tick, 0, MAX_TICK, 'show tick');
  const segment = segmentAtTick(timeline, tick);
  const offsetTick = tick - segment.startTick;
  const local = Math.floor(offsetTick / frameTicks(segment.rate));
  return {
    tick,
    microseconds: ticksToMicroseconds(tick),
    frame: segment.first + local,
    window: segment.window,
    rate: segment.rate,
    offsetTick,
  };
}

export interface Junction {
  /** Global frame number of the incoming segment's first frame. */
  frame: number;
  tick: number;
  microseconds: number;
  outgoing: { window: string; rate: Rate; lastFrame: number };
  incoming: { window: string; rate: Rate; firstFrame: number };
  rateChanged: boolean;
}

/** Describe the boundary at a global cut frame (the first frame of a window). */
export function junctionAtFrame(timeline: Timeline, frame: number): Junction {
  const index = timeline.segments.findIndex(segment => segment.first === frame);
  expect(index > 0, 'field', 'requested frame is not a changeover between two windows');
  const outgoing = timeline.segments[index - 1]!;
  const incoming = timeline.segments[index]!;
  expect(incoming.startTick === outgoing.endTick, 'policy', 'timeline windows are not contiguous');
  return {
    frame,
    tick: incoming.startTick,
    microseconds: ticksToMicroseconds(incoming.startTick),
    outgoing: { window: outgoing.window, rate: outgoing.rate, lastFrame: outgoing.last - 1 },
    incoming: { window: incoming.window, rate: incoming.rate, firstFrame: incoming.first },
    rateChanged: incoming.rate !== outgoing.rate,
  };
}

/**
 * Resolve the material rate for a frame boundary observation. A cut frame
 * belongs to the incoming window; every other frame resolves uniquely.
 */
export function rateAtFrame(timeline: Timeline, frame: number): Rate {
  const segment = timeline.segments.find(row => frame >= row.first && frame < row.last);
  expect(segment, 'field', 'frame is outside the screening timeline');
  return segment!.rate;
}
