import assert from 'node:assert/strict';
import { freezeOpening,openBook } from '../src/archive/session.js';
import { scanSpool } from '../src/index/spool.js';
import { auditRun } from '../src/screening/audit.js';
import { inspectTransitions } from '../src/screening/coverage.js';
import { locateFrame,prepareScreening } from '../src/screening/plan.js';
import { describeJunction,jumpToTick,roomRateVerdict,showTimeline } from '../src/screening/showtime.js';
import { TICKS_PER_SECOND } from '../src/screening/timeline.js';
import { marksFile,order,room,spare,withBadSecond } from './catalog.js';
import { mixedInputs,mixedOrder,mixedRoom,slowRoom,splitInputs } from './catalog.js';

const sources=[withBadSecond(),spare()];
const inspection=scanSpool(sources[0]!);
assert.deepEqual(inspection.entries.map(x=>x.health),['good','broken']);
const plan=prepareScreening(sources,order,room,310);
assert.deepEqual(plan.reels.map(x=>x.chosen?.copy),['main-a','spare-b']);
const at=locateFrame(plan,800);
assert.ok(at.located && at.address===1300 && at.skip===20);
const book=freezeOpening(sources,{order,room,minute:310});
const opened=openBook(book);
assert.equal(opened.opening.id,plan.id);
const transitions=inspectTransitions(opened.opening,25);
assert.equal(transitions.changes[0]?.sourceChanged,true);
const observed=auditRun(book,marksFile());
assert.equal(observed.approved,true);
assert.equal(observed.interruptions[0]?.frame,200);

// Mixed-rate charity screening: 24fps short feature followed by 25fps featurette.
const timeline=showTimeline(mixedOrder);
assert.equal(timeline.mixed,true);
assert.equal(timeline.durationMicroseconds,45_000_000);
assert.deepEqual(timeline.changeovers.map(c=>[c.frame,c.microseconds,c.outgoingRate,c.incomingRate]),
  [[840,35_000_000,24,25]]);
const mixed=prepareScreening(mixedInputs(),mixedOrder,mixedRoom,410);
assert.equal(mixed.approved,true);
// Jump from a whole-show timecode to the rate changeover and identify both originals.
const junction=describeJunction(mixed,840);
assert.equal(junction.outgoing.copy,'feature-b');
assert.equal(junction.incoming.copy,'featurette-a');
assert.equal(junction.outgoing.rate,24);
assert.equal(junction.incoming.rate,25);
// A jump ten 25fps frames into the featurette lands on the right frame and source.
const jumped=jumpToTick(mixed,35*TICKS_PER_SECOND+10*24_000_000);
assert.equal(jumped.located,true);
assert.equal(jumped.frame,850);
assert.equal(jumped.copy,'featurette-a');
// A single-rate hall must pause the whole show, even though each spool scans on its own.
assert.equal(roomRateVerdict(mixedOrder,slowRoom).mustPause,true);
assert.equal(prepareScreening(mixedInputs(),mixedOrder,slowRoom,410).approved,false);
// Splitting the program into two files preserves position and real durations.
const split=prepareScreening(splitInputs(),mixedOrder,mixedRoom,410);
assert.deepEqual(split.timeline,mixed.timeline);
// A frozen, offline book recomputes the identical mixed-rate opening.
const mixedBook=freezeOpening(mixedInputs(),{order:mixedOrder,room:mixedRoom,minute:410});
const reopened=openBook(mixedBook);
assert.equal(reopened.opening.id,mixed.id);
assert.equal(reopened.opening.timeline.changeovers[0]?.frame,840);
const reopenedEdge=locateFrame(reopened.opening,840);
assert.ok(reopenedEdge.located && reopenedEdge.rate===25 && reopenedEdge.copy==='featurette-a');

console.log(JSON.stringify({decoded:inspection.entries.map(entry=>entry.health),opening:opened.verified,
  candidates:plan.reels.map(x=>x.chosen?.copy),address:at.address,skip:at.skip,audited:observed.approved,
  mixedRate:{rates:timeline.rates,durationMicroseconds:timeline.durationMicroseconds,
    changeover:junction.frame,outgoing:junction.outgoing.copy,incoming:junction.incoming.copy,
    singleRateHallPauses:roomRateVerdict(mixedOrder,slowRoom).mustPause,
    splitPreserved:JSON.stringify(split.timeline)===JSON.stringify(mixed.timeline)}}));
