import test from 'node:test';
import assert from 'node:assert/strict';
import {createWakePolicy, createActivityTracker} from '../../services/runtime/src/core/runtime.mjs';
import {sanitizeActivity} from '../../services/runtime/src/adapters/activity-contract.mjs';
function harness() {
 let at=1000;
 const policy=createWakePolicy({now:()=>at});
 const agent=createActivityTracker({now:()=>at,onEvent:policy.observe});
 const runs=new Map(),ended=new Set(['completed','cancelled','failed']);
 return {policy,agent,
  send(state,session='a',override={}){
   const cur=runs.get(session)||{run:0,seq:0,ended:true};
   if(cur.ended){cur.run+=1;cur.seq=0;cur.ended=false;}
   cur.seq+=1;if(ended.has(state))cur.ended=true;runs.set(session,cur);
   return agent.report(sanitizeActivity({source:'fixture',session,run:cur.run,seq:cur.seq,state,...override}));
  },
  advance(ms){at+=ms;}};
}
test('eight-hour task stays active; tool traffic and silence never periodically wake',()=>{
 const h=harness();h.send('thinking');assert.equal(h.policy.take(true).reason,'start');
 for(let i=0;i<1000;i++){h.advance(1000);h.send('working');h.advance(1000);h.send('thinking');assert.equal(h.policy.take(true),null);}
 h.advance(8*60*60*1000);assert.equal(h.agent.status().state,'thinking');assert.equal(h.agent.status().stale,true);assert.equal(h.policy.take(true),null);
 h.send('completed');assert.equal(h.policy.take(true).reason,'complete');assert.equal(h.agent.status().activeSessions,0);
});
test('duplicate and reordered reports do not retrigger; repeated completion is suppressed',()=>{
 const h=harness();h.send('thinking');h.send('thinking','a',{run:1,seq:1});assert.equal(h.agent.status().eventCount,1);
 assert.equal(h.policy.take(true).reason,'start');h.advance(10001);h.send('completed');assert.equal(h.policy.take(true).reason,'complete');
 h.advance(10001);h.send('completed');assert.equal(h.policy.take(true),null);
});
test('quick task coalesces start into completion and obeys global cooldown',()=>{
 const h=harness();h.send('thinking');h.advance(1);h.send('completed');assert.equal(h.policy.take(true).reason,'complete');
 h.advance(1);h.send('thinking');assert.equal(h.policy.take(true),null);h.advance(10000);assert.equal(h.policy.take(true).reason,'start');
});
test('pause drops queued events and reconnect cannot replay old events',()=>{
 const h=harness();h.send('thinking');assert.equal(h.policy.take(false),null);assert.equal(h.policy.take(true),null);
 h.advance(1);h.send('needs_user');h.advance(60001);assert.equal(h.policy.take(true),null);
});
test('permission request is prioritized across sessions; cancellation clears stale wake',()=>{
 const h=harness();h.send('needs_user');h.advance(1);h.send('thinking','b');assert.equal(h.policy.take(true).reason,'attention');
 h.advance(10001);h.send('thinking');h.advance(1);h.send('cancelled');assert.equal(h.policy.take(true),null);
});
test('completion of one concurrent task can wake even while another task remains active',()=>{
 const h=harness();h.send('thinking');h.policy.take(true);h.advance(10001);h.send('working','b');h.send('completed');
 assert.equal(h.agent.status().state,'working');assert.equal(h.policy.take(true).mode,'complete');
});
test('resume work invalidates an unsent permission request',()=>{
 const h=harness();h.send('needs_user');h.advance(1);h.send('working');assert.equal(h.policy.take(true),null);
});
test('interleaved same-millisecond retransmission cannot reopen a completed task',()=>{
 const h=harness();h.send('thinking');h.send('completed');h.send('thinking','a',{run:1,seq:3});
 assert.equal(h.agent.status().state,'complete');assert.equal(h.agent.status().eventCount,2);assert.equal(h.policy.take(true).reason,'complete');
});
test('user operations bypass the event cooldown and are not displaced by later activity events',()=>{
 const h=harness();h.send('thinking');assert.equal(h.policy.take(true).reason,'start');
 h.advance(1);h.policy.requestUser('theme','op-1');h.send('needs_user');h.policy.requestConnection();
 const wake=h.policy.take(true);assert.deepEqual([wake.reason,wake.kind,wake.operation],['user','theme','op-1']);
 h.advance(1);h.send('completed');assert.equal(h.policy.take(true),null);
 h.policy.requestUser('wake','op-2');assert.equal(h.policy.take(false),null);assert.equal(h.policy.take(true),null);
});
test('explicit connection/install wakes are bounded and do not override pending task attention',()=>{
 const h=harness();h.policy.requestConnection();assert.equal(h.policy.take(true).reason,'connection');assert.equal(h.policy.take(true),null);
 h.advance(10001);h.send('needs_user');h.policy.requestConnection('installed');assert.equal(h.policy.take(true).reason,'attention');
 h.advance(10001);h.policy.requestConnection('installed');assert.equal(h.policy.take(true).reason,'installed');
});
test('clearing event wakes preserves queued user and connection requests',()=>{
 const h=harness();h.send('needs_user');h.policy.clearEvents();assert.equal(h.policy.take(true),null);
 h.policy.requestUser('theme','op-reset');h.policy.clearEvents();assert.equal(h.policy.take(true).operation,'op-reset');
 h.advance(10001);h.policy.requestConnection();h.policy.clearEvents();assert.equal(h.policy.take(true).reason,'connection');
});
