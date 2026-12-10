import type { Reel } from '../src/index/reel.js';
import { packSpool, scanSpool } from '../src/index/spool.js';
import { packMarks, type Mark } from '../src/index/marks.js';
import type { ProjectionRoom,ScreeningOrder } from '../src/venue/contract.js';

export const order: ScreeningOrder = {
  id:'evening',venue:'river-hall',edition:'tour-cut',format:'wide',rate:24,earliest:300,latest:329,
  windows:[
    {id:'opening',first:0,last:600,openSignal:38},
    {id:'closing',first:600,last:960,openSignal:50},
  ],
};
export const room: ProjectionRoom = {
  id:'river-hall',depot:['east','west'],formats:['wide'],rates:[24],maxReelBytes:5000,maxSeekFrames:199,mirrorAllowed:true,
};
export const first: Reel = {
  edition:order.edition,copy:'main-a',ordinal:1,kind:'projection',format:order.format,rate:order.rate,
  first:0,count:600,bytes:4800,
  anchors:[{frame:0,offset:0,signal:38},{frame:200,offset:1600,signal:42},{frame:400,offset:3200,signal:47}],
};
export const second: Reel = {
  edition:order.edition,copy:'main-b',ordinal:2,kind:'projection',format:order.format,rate:order.rate,
  first:600,count:360,bytes:2900,
  anchors:[{frame:600,offset:0,signal:50},{frame:780,offset:1450,signal:60}],
};
export const mirror: Reel = {
  ...second,copy:'spare-b',kind:'mirror',bytes:2600,
  anchors:[{frame:600,offset:0,signal:50},{frame:780,offset:1300,signal:60}],
};
export const spool = (depot:string,lot:string,...reels:Reel[]) => packSpool({depot,lot,reels});
export const preferred = () => spool('east','primary',first,second);
export const spare = () => spool('west','reserve',mirror);
export const allInputs = () => [preferred(),spare()];

export function withBadSecond(): Buffer {
  const bytes=preferred();
  const slot=scanSpool(bytes).entries[1]!;
  bytes[slot.start+slot.size-1]! ^= 1;
  return bytes;
}

export function observations(): Mark[] {
  return [
    {kind:'cue',frame:0,minute:310,signal:38},
    {kind:'pause',frame:200,minute:312,cause:'technical'},
    {kind:'resume',frame:200,minute:313,signal:42},
    {kind:'cue',frame:600,minute:316,signal:50},
    {kind:'cue',frame:780,minute:317,signal:60},
    {kind:'finish',frame:960,minute:320},
  ];
}

export const marksFile = (marks = observations()): Buffer => packMarks({venue:room.id,order:order.id,run:'test-run',marks});

// ---------------------------------------------------------------------------
// Mixed-rate charity screening: a 24fps short feature followed by 25fps reels.
// Each window carries its own rate; the order-level rate stays 24 so legacy
// uniform-rate arrangements remain readable.
// ---------------------------------------------------------------------------
export const mixedOrder: ScreeningOrder = {
  id:'benefit',venue:'plaza-hall',edition:'charity-cut',format:'wide',rate:24,earliest:400,latest:459,
  windows:[
    {id:'short-feature',first:0,last:600,openSignal:31,rate:24},
    {id:'feature-tail',first:600,last:840,openSignal:41,rate:24},
    {id:'featurette',first:840,last:1090,openSignal:61,rate:25},
  ],
};
export const mixedRoom: ProjectionRoom = {
  id:'plaza-hall',depot:['east','west'],formats:['wide'],rates:[24,25],maxReelBytes:6000,
  maxSeekFrames:300,mirrorAllowed:true,
};
export const featureReel: Reel = {
  edition:mixedOrder.edition,copy:'feature-a',ordinal:1,kind:'projection',format:'wide',rate:24,
  first:0,count:600,bytes:4800,
  anchors:[{frame:0,offset:0,signal:31},{frame:300,offset:2400,signal:33}],
};
export const tailReel: Reel = {
  edition:mixedOrder.edition,copy:'feature-b',ordinal:2,kind:'projection',format:'wide',rate:24,
  first:600,count:240,bytes:1900,
  anchors:[{frame:600,offset:0,signal:41},{frame:720,offset:950,signal:44}],
};
export const featuretteReel: Reel = {
  edition:mixedOrder.edition,copy:'featurette-a',ordinal:3,kind:'projection',format:'wide',rate:25,
  first:840,count:250,bytes:2000,
  anchors:[{frame:840,offset:0,signal:61},{frame:965,offset:1000,signal:64}],
};
/** All three originals delivered on one physical spool. */
export const mixedSpool = (): Buffer => spool('east','benefit-primary',featureReel,tailReel,featuretteReel);
/** The same program split across two physical files; cumulative timing must not change. */
export const splitFeatureSpool = (): Buffer => spool('east','benefit-split-a',featureReel,tailReel);
export const splitFeaturetteSpool = (): Buffer => spool('west','benefit-split-b',featuretteReel);
export const mixedInputs = (): Buffer[] => [mixedSpool()];
export const splitInputs = (): Buffer[] => [splitFeatureSpool(),splitFeaturetteSpool()];
/** A hall that can only run the 24fps material on its own, never the whole show. */
export const slowRoom: ProjectionRoom = {
  ...mixedRoom,rates:[24],
};
