import assert from 'node:assert/strict';
import test from 'node:test';
import { IndexError } from '../src/index/fields.js';
import { packSpool } from '../src/index/spool.js';
import { prepareScreening, locateFrame } from '../src/screening/plan.js';
import {
  buildTimeline, frameTicks, locateAtTick, junctionAtFrame, rateAtFrame,
  TICKS_PER_MICROSECOND, TICKS_PER_SECOND,
} from '../src/screening/timeline.js';
import {
  describeJunction, jumpToTick, roomRateVerdict, showTimeline,
} from '../src/screening/showtime.js';
import { inspectTransitions } from '../src/screening/coverage.js';
import { screeningOf } from '../src/venue/contract.js';
import {
  allInputs, featureReel, featuretteReel, mixedInputs, mixedOrder, mixedRoom,
  order, room, splitInputs, slowRoom, spool, tailReel,
} from '../examples/catalog.js';

const at = 410;
const plan = () => prepareScreening(mixedInputs(), mixedOrder, mixedRoom, at);

test('every supported frame rate occupies a whole, exact number of ticks', () => {
  assert.equal(TICKS_PER_MICROSECOND, 600);
  for (const rate of [24, 25, 30] as const) {
    // Exactness lives on the integer tick grid: no rounding, ever.
    assert.equal(Number.isInteger(frameTicks(rate)), true);
    assert.equal(frameTicks(rate) * rate, TICKS_PER_SECOND);
  }
  // Microsecond conversion is a defined floor; a 25fps frame is 40,000 whole us.
  assert.equal(frameTicks(25) / TICKS_PER_MICROSECOND, 40_000);
  assert.equal(Math.floor(frameTicks(24) / TICKS_PER_MICROSECOND), 41_666);
});

test('the mixed timeline keeps exact, cumulative segment durations without float drift', () => {
  const timeline = buildTimeline(mixedOrder);
  assert.deepEqual(timeline.rates, [24, 25]);
  assert.equal(timeline.mixed, true);
  // 840 frames at 24fps = 35s; 250 frames at 25fps = 10s; total 45s.
  assert.equal(timeline.durationTicks, 45 * TICKS_PER_SECOND);
  assert.equal(timeline.durationMicroseconds, 45_000_000);
  const [a, b, c] = timeline.segments;
  assert.equal(a!.startTick, 0);
  assert.equal(b!.startTick, a!.endTick);
  assert.equal(c!.startTick, b!.endTick);
  assert.equal(c!.startTick, 35 * TICKS_PER_SECOND);
  assert.deepEqual(timeline.changeovers, [
    { at: 35 * TICKS_PER_SECOND, atMicroseconds: 35_000_000, frame: 840 },
  ]);
});

test('a whole-show tick resolves to the correct rate-specific frame at the cut', () => {
  const timeline = buildTimeline(mixedOrder);
  const cut = 35 * TICKS_PER_SECOND;
  const last24 = locateAtTick(timeline, cut - 1);
  const first25 = locateAtTick(timeline, cut);
  assert.equal(last24.frame, 839);
  assert.equal(last24.rate, 24);
  assert.equal(last24.window, 'feature-tail');
  assert.equal(first25.frame, 840);
  assert.equal(first25.rate, 25);
  assert.equal(first25.window, 'featurette');
  // A one-tick pause cannot be misread: the boundary still separates two rates.
  assert.notEqual(last24.rate, first25.rate);
  assert.equal(rateAtFrame(timeline, 839), 24);
  assert.equal(rateAtFrame(timeline, 840), 25);
  assert.throws(() => rateAtFrame(timeline, 1090), IndexError);
});

test('junction lookup names the last outgoing and first incoming originals', () => {
  const opening = plan();
  assert.equal(opening.approved, true);
  const junction = describeJunction(opening, 840);
  assert.equal(junction.rateChanged, true);
  assert.equal(junction.tick, 35 * TICKS_PER_SECOND);
  assert.deepEqual(
    { window: junction.outgoing.window, rate: junction.outgoing.rate, lastFrame: junction.outgoing.lastFrame, copy: junction.outgoing.copy },
    { window: 'feature-tail', rate: 24, lastFrame: 839, copy: 'feature-b' },
  );
  assert.deepEqual(
    { window: junction.incoming.window, rate: junction.incoming.rate, firstFrame: junction.incoming.firstFrame, copy: junction.incoming.copy },
    { window: 'featurette', rate: 25, firstFrame: 840, copy: 'featurette-a' },
  );
  assert.equal(junction.outgoing.source!.spool, junction.incoming.source!.spool);
  assert.equal(junctionAtFrame(opening.timeline, 840).outgoing.lastFrame, 839);
  assert.throws(() => junctionAtFrame(opening.timeline, 100), IndexError);
});

test('a frame observation resolves the actual material rate, even at a single-frame boundary', () => {
  const opening = plan();
  const before = locateFrame(opening, 839);
  const after = locateFrame(opening, 840);
  assert.ok(before.located && after.located);
  assert.equal(before.rate, 24);
  assert.equal(after.rate, 25);
  assert.equal(after.copy, 'featurette-a');
  assert.equal(after.address, 0);
});

test('a hall supporting only one required rate blocks the whole show, despite a playable spool', () => {
  // The 24fps material opens and scans fine on its own.
  const alone = prepareScreening([spool('east', 'partial', featureReel, tailReel)], mixedOrder, slowRoom, at);
  assert.equal(alone.approved, false);
  // With every original present, the room still cannot run the 25fps segment.
  const blocked = prepareScreening(mixedInputs(), mixedOrder, slowRoom, at);
  assert.equal(blocked.approved, false);
  assert.deepEqual(blocked.constraints, ['room-incompatible']);
  const verdict = roomRateVerdict(mixedOrder, slowRoom);
  assert.equal(verdict.mustPause, true);
  assert.deepEqual(verdict.missing, [25]);
  assert.deepEqual(verdict.supported, [24]);
  // ...yet timing geometry remains derivable offline from the order alone.
  const point = locateAtTick(blocked.timeline, 35 * TICKS_PER_SECOND);
  assert.equal(point.frame, 840);
  assert.equal(point.rate, 25);
  // Source binding is withheld while the plan cannot be approved.
  const jump = jumpToTick(blocked, 35 * TICKS_PER_SECOND);
  assert.equal(jump.located, false);
  assert.equal(jump.reason, 'plan-blocked');
  assert.equal(jump.frame, 840);
});

test('a capable room approves and binds a whole-show tick to the selected original', () => {
  const opening = plan();
  const jump = jumpToTick(opening, 35 * TICKS_PER_SECOND + frameTicks(25) * 10);
  assert.equal(jump.located, true);
  assert.equal(jump.frame, 850);
  assert.equal(jump.rate, 25);
  assert.equal(jump.copy, 'featurette-a');
  assert.equal(roomRateVerdict(mixedOrder, mixedRoom).mustPause, false);
  assert.throws(() => locateAtTick(opening.timeline, opening.timeline.durationTicks), IndexError);
});

test('splitting the program into several files never changes cumulative time or position', () => {
  const oneFile = prepareScreening(mixedInputs(), mixedOrder, mixedRoom, at);
  const twoFiles = prepareScreening(splitInputs(), mixedOrder, mixedRoom, at);
  assert.equal(oneFile.approved, true);
  assert.equal(twoFiles.approved, true);
  // Timeline is derived from the order, not the physical file layout.
  assert.deepEqual(twoFiles.timeline, oneFile.timeline);
  const geometry = (junction: ReturnType<typeof describeJunction>) => ({
    frame: junction.frame, tick: junction.tick, microseconds: junction.microseconds,
    rateChanged: junction.rateChanged,
    outgoing: { window: junction.outgoing.window, rate: junction.outgoing.rate, lastFrame: junction.outgoing.lastFrame, copy: junction.outgoing.copy },
    incoming: { window: junction.incoming.window, rate: junction.incoming.rate, firstFrame: junction.incoming.firstFrame, copy: junction.incoming.copy },
  });
  const junctionA = describeJunction(oneFile, 840);
  const junctionB = describeJunction(twoFiles, 840);
  // Same position, real durations and selected originals regardless of splitting.
  assert.deepEqual(geometry(junctionB), geometry(junctionA));
  // The split layout only changes which physical spool owns each side.
  assert.notEqual(junctionB.incoming.source!.spool, junctionB.outgoing.source!.spool);
  assert.equal(junctionB.incoming.copy, 'featurette-a');
  assert.equal(junctionB.outgoing.copy, 'feature-b');
});

test('transition records carry exact ticks and the rates on both sides of the cut', () => {
  const changes = inspectTransitions(plan(), 5);
  assert.equal(changes.mixed, true);
  const cut = changes.changes.find(change => change.rateChanged)!;
  assert.equal(cut.at, 840);
  assert.equal(cut.tick, 35 * TICKS_PER_SECOND);
  assert.equal(cut.outgoingRate, 24);
  assert.equal(cut.incomingRate, 25);
  assert.equal(cut.outgoingCopy, 'feature-b');
  assert.equal(cut.incomingCopy, 'featurette-a');
  // The equal-rate cut between the two 24fps windows is flagged as unchanged.
  const steady = changes.changes.find(change => change.at === 600)!;
  assert.equal(steady.rateChanged, false);
});

test('a reel whose rate does not match its window is rejected as incompatible', () => {
  const wrongRate = { ...featuretteReel, rate: 24 as const };
  const checked = prepareScreening(
    [spool('east', 'benefit-primary', featureReel, tailReel),
      packSpool({ depot: 'east', lot: 'mismatch', reels: [wrongRate] })],
    mixedOrder, mixedRoom, at,
  );
  assert.equal(checked.approved, false);
  const window3 = checked.reels[2]!;
  assert.equal(window3.status, 'missing');
  assert.deepEqual(window3.declined[0]!.reasons, ['incompatible-picture']);
});

test('legacy uniform-rate orders without window rates stay valid and readable', () => {
  const reparsed = screeningOf(order);
  assert.deepEqual(reparsed, order);
  assert.equal(order.windows.every(window => window.rate === undefined), true);
  const legacy = prepareScreening(allInputs(), order, room, 310);
  assert.equal(legacy.approved, true);
  const timeline = buildTimeline(order);
  assert.equal(timeline.mixed, false);
  assert.deepEqual(timeline.rates, [order.rate]);
  // The legacy digest is unchanged because the timeline sits outside the hash.
  assert.equal(typeof legacy.id, 'string');
  assert.equal(legacy.id.length, 64);
});

test('showTimeline is deterministic and reports the same changeover offline', () => {
  const report = showTimeline(mixedOrder);
  assert.equal(report.mixed, true);
  assert.equal(report.durationMicroseconds, 45_000_000);
  assert.deepEqual(report.changeovers, [
    { frame: 840, tick: 35 * TICKS_PER_SECOND, microseconds: 35_000_000, outgoingRate: 24, incomingRate: 25 },
  ]);
  assert.deepEqual(showTimeline(mixedOrder), report);
});
