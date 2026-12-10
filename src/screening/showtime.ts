import type { Source } from './intake.js';
import { locateFrame, type ScreeningPlan } from './plan.js';
import {
  buildTimeline, frameTicks, junctionAtFrame, locateAtTick, rateAtFrame,
  ticksToMicroseconds,
} from './timeline.js';
import type { ProjectionRoom, ScreeningOrder } from '../venue/contract.js';

export interface TimelineReport {
  order: string;
  mixed: boolean;
  rates: number[];
  durationTicks: number;
  durationMicroseconds: number;
  segments: Array<{
    window: string;
    rate: number;
    first: number;
    last: number;
    startTick: number;
    startMicroseconds: number;
    durationTicks: number;
    durationMicroseconds: number;
  }>;
  changeovers: Array<{
    frame: number;
    tick: number;
    microseconds: number;
    outgoingRate: number;
    incomingRate: number;
  }>;
}

/** Pure, deterministic timeline derived only from the order (independent of file splits). */
export function showTimeline(order: ScreeningOrder): TimelineReport {
  const timeline = buildTimeline(order);
  return {
    order: timeline.order,
    mixed: timeline.mixed,
    rates: timeline.rates,
    durationTicks: timeline.durationTicks,
    durationMicroseconds: timeline.durationMicroseconds,
    segments: timeline.segments.map(segment => ({
      window: segment.window,
      rate: segment.rate,
      first: segment.first,
      last: segment.last,
      startTick: segment.startTick,
      startMicroseconds: ticksToMicroseconds(segment.startTick),
      durationTicks: segment.durationTicks,
      durationMicroseconds: segment.durationMicroseconds,
    })),
    changeovers: timeline.changeovers.map(change => ({
      frame: change.frame,
      tick: change.at,
      microseconds: change.atMicroseconds,
      outgoingRate: rateAtFrame(timeline, change.frame - 1),
      incomingRate: rateAtFrame(timeline, change.frame),
    })),
  };
}

export interface JumpResult {
  tick: number;
  microseconds: number;
  frame: number;
  window: string;
  rate: number;
  located: boolean;
  /** Selected physical original for the resolved frame, when the plan is approved. */
  copy: string | null;
  source: Source | null;
  anchor: number | null;
  skip: number | null;
  reason?: string;
}

/**
 * Jump from a whole-show tick to the frame projected then, and bind it to the
 * chosen original. Timing geometry is always returned; the physical source is
 * withheld until the plan can be approved.
 */
export function jumpToTick(plan: ScreeningPlan, tick: number): JumpResult {
  const point = locateAtTick(plan.timeline, tick);
  if (!plan.approved) {
    return {
      tick: point.tick, microseconds: point.microseconds, frame: point.frame, window: point.window,
      rate: point.rate, located: false, copy: null, source: null, anchor: null, skip: null,
      reason: 'plan-blocked',
    };
  }
  const found = locateFrame(plan, point.frame);
  if (!found.located) {
    return {
      tick: point.tick, microseconds: point.microseconds, frame: point.frame, window: point.window,
      rate: point.rate, located: false, copy: null, source: null, anchor: null, skip: null,
      reason: found.reason,
    };
  }
  return {
    tick: point.tick,
    microseconds: point.microseconds,
    frame: point.frame,
    window: point.window,
    rate: point.rate,
    located: true,
    copy: found.copy,
    source: found.source,
    anchor: found.anchor,
    skip: found.skip,
  };
}

export interface JunctionReport {
  frame: number;
  tick: number;
  microseconds: number;
  rateChanged: boolean;
  outgoing: { window: string; rate: number; lastFrame: number; copy: string | null; source: Source | null };
  incoming: { window: string; rate: number; firstFrame: number; copy: string | null; source: Source | null };
}

/**
 * Identify, at a changeover, which original owns the last frame of the outgoing
 * segment and which owns the first frame of the incoming one.
 */
export function describeJunction(plan: ScreeningPlan, frame: number): JunctionReport {
  const junction = junctionAtFrame(plan.timeline, frame);
  const lastFrame = locateFrame(plan, junction.outgoing.lastFrame);
  const firstFrame = locateFrame(plan, junction.incoming.firstFrame);
  return {
    frame: junction.frame,
    tick: junction.tick,
    microseconds: junction.microseconds,
    rateChanged: junction.rateChanged,
    outgoing: {
      window: junction.outgoing.window,
      rate: junction.outgoing.rate,
      lastFrame: junction.outgoing.lastFrame,
      copy: lastFrame.located ? lastFrame.copy : null,
      source: lastFrame.located ? lastFrame.source : null,
    },
    incoming: {
      window: junction.incoming.window,
      rate: junction.incoming.rate,
      firstFrame: junction.incoming.firstFrame,
      copy: firstFrame.located ? firstFrame.copy : null,
      source: firstFrame.located ? firstFrame.source : null,
    },
  };
}

export interface RoomRateVerdict {
  /** The hall must pause the whole show whenever it cannot run every required rate. */
  mustPause: boolean;
  required: number[];
  supported: number[];
  missing: number[];
  reason: string | null;
}

/** A hall that supports only one of the program's rates cannot run the whole show. */
export function roomRateVerdict(order: ScreeningOrder, room: ProjectionRoom): RoomRateVerdict {
  const required = buildTimeline(order).rates;
  const missing = required.filter(rate => !room.rates.includes(rate));
  return {
    mustPause: missing.length > 0,
    required,
    supported: required.filter(rate => room.rates.includes(rate)),
    missing,
    reason: missing.length ? 'room-missing-rate' : null,
  };
}

export { frameTicks };
