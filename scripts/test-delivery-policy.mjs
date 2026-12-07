import test from 'node:test';
import assert from 'node:assert/strict';
import {availableDeliverySlots,deliverySelectionError} from '../src/lib/delivery-policy.ts';
const d=s=>new Date('2026-12-07T'+s+':00+05:30');
const values=(role,t)=>availableDeliverySlots(role,d(t)).map(s=>s.value);
test('retail opening and cutoff in IST, independent of server timezone',()=>{
 assert.deepEqual(values('b2c','08:59'),[]);
 assert.equal(values('b2c','09:00')[0],'ASAP');
 assert.equal(values('b2c','20:59')[0],'ASAP');
 assert.deepEqual(values('b2c','21:00'),[]);
});
test('two-hour slots disappear at their start, with explicit dates',()=>{
 assert.deepEqual(values('b2c','09:59'),['ASAP','2026-12-07 | 10 AM – 12 PM','2026-12-07 | 12 PM – 2 PM','2026-12-07 | 2 PM – 4 PM','2026-12-07 | 4 PM – 6 PM']);
 assert.equal(values('b2c','10:00').length,4);
 assert.deepEqual(values('b2c','18:00'),['ASAP']);
});
test('B2B can book one 8–10 morning slot overnight, including midnight rollover',()=>{
 assert.deepEqual(values('b2b','21:00'),['2026-12-08 | 8 AM – 10 AM']);
 assert.deepEqual(values('b2b','23:59'),['2026-12-08 | 8 AM – 10 AM']);
 assert.deepEqual(values('b2b','00:00'),['2026-12-07 | 8 AM – 10 AM']);
 assert.ok(deliverySelectionError('b2b','ASAP',d('21:00')));
 assert.equal(deliverySelectionError('b2b','2026-12-08 | 8 AM – 10 AM',d('21:00')),null);
});
test('reject stale choice and unauthorized morning time for retail',()=>{
 assert.ok(deliverySelectionError('b2c','2026-12-07 | 10 AM – 12 PM',d('10:00')));
 assert.ok(deliverySelectionError('b2c','2026-12-08 | 8 AM – 10 AM',d('09:30')));
});
test('calendar boundary uses next IST date',()=>{
 const result=availableDeliverySlots('b2b',new Date('2026-12-31T18:00:00Z'));
 assert.deepEqual(result.map(s=>s.value),['2027-01-01 | 8 AM – 10 AM']);
});
