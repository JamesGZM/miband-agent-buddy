import test from 'node:test';
import assert from 'node:assert/strict';
import {runtimeHarness,ack} from '../helpers/runtime.mjs';
import {channelEvidence} from '../../services/runtime/src/core/runtime.mjs';

test('missing app ACK probes without tearing down a healthy transport, retaining first cause',async t=>{
  let reply=true;
  const h=runtimeHarness({onWrite(c,child){
    if(c.op==='launch_buddy')child.later({event:'result',id:c.id,ok:true});
    if(c.op==='snapshot'&&reply)child.later(ack(c.payload));
    if(c.op==='ping')child.later({event:'result',id:c.id,ok:true});
  }});t.after(()=>h.runtime.stop());
  await h.connect();await h.clock.advance(4000);reply=false;
  await h.clock.advance(12000);
  assert.equal(h.children[0].killed,0);assert.equal(h.children.length,1);
  assert.ok(h.calls.some(c=>String(c.id).startsWith('link-ping-')));
  const first=structuredClone(h.state.diagnostics.firstAnomaly);
  assert.equal(first.code,'ack_timeout');assert.equal(first.layer,'application');
  reply=true;await h.clock.advance(60000);
  assert.equal(h.state.connection,'connected');assert.deepEqual(h.state.diagnostics.firstAnomaly,first);
});
test('native SPP close keeps first error and original exit evidence across worker reconnect',async t=>{
  const h=runtimeHarness();t.after(()=>h.runtime.stop());await h.connect();
  h.children[0].event({event:'error',code:'bluetooth_link_closed',message:'fixed error'});
  h.children[0].handlers.onClose({code:1,signal:null});
  const first=structuredClone(h.state.diagnostics.firstAnomaly);
  assert.equal(first.code,'bluetooth_link_closed');assert.equal(first.layer,'link');assert.equal(first.exitCode,1);
  await h.clock.advance(2000);h.children[1].event({event:'authenticated'});
  await h.clock.advance(20000);
  assert.deepEqual(h.state.diagnostics.firstAnomaly,first);
  h.children[0].event({event:'error',code:'auth_rejected',message:'stale'});
  assert.deepEqual(h.state.diagnostics.firstAnomaly,first);
  await h.runtime.dispatch({op:'connect',address:'fixture',key:'0'.repeat(32)});
  assert.equal(h.state.diagnostics.firstAnomaly,null);
});
test('channel lifecycle is capability gated and sanitizes first channel error',async t=>{
  const h=runtimeHarness({onWrite(c,child){
    if(c.op==='launch_buddy')child.later({event:'result',id:c.id,ok:true});
    if(c.op==='snapshot')child.later(ack(c.payload,{capabilities:{channelLifecycle:true},channelLifecycle:{state:'open',firstReason:'closed',firstCode:1006,firstAt:100,private:'synthetic-private-value'}}));
  }});t.after(()=>h.runtime.stop());await h.connect();await h.clock.advance(4000);
  assert.equal(h.state.diagnostics.firstAnomaly.code,'channel_closed');
  assert.equal(h.state.diagnostics.firstAnomaly.bandCode,1006);
  assert.ok(!JSON.stringify(h.state.diagnostics).includes('synthetic-private-value'));
});

for(const probe of [false,null])test(`two failed device probes rebuild the worker (${probe===null?'timeout':'negative reply'})`,async t=>{
  let reply=true;
  const h=runtimeHarness({onWrite(c,child){
    if(c.op==='snapshot'&&reply)child.later(ack(c.payload,{keepScreen:'on',wakeDisplay:{id:c.payload.wakeId,remainingMs:20000}}));
    if(c.op==='ping'&&String(c.id).startsWith('link-ping-')&&probe!==null)child.later({event:'result',id:c.id,ok:probe});
    if(c.op==='launch_buddy')child.later({event:'result',id:c.id,ok:true});
  }});t.after(()=>h.runtime.stop());await h.connect();await h.clock.advance(20000);reply=false;
  await h.clock.advance(11000);assert.equal(h.children[0].killed,0,'one missing receipt/probe must not restart SPP');
  await h.clock.advance(30000);assert.equal(h.children[0].killed,1);
  assert.equal(h.state.diagnostics.firstAnomaly.code,'ack_timeout');
  assert.ok(h.states.some(s=>s.diagnostics.recoveryLayer==='transport'));
});
test('legacy ACKs and malformed channel fields cannot inject diagnostic strings',()=>{
  assert.equal(channelEvidence({channelLifecycle:{firstReason:'closed'}}),null);
  assert.deepEqual(channelEvidence({capabilities:{channelLifecycle:true},channelLifecycle:{firstReason:'private',firstCode:-1,firstAt:Infinity,closes:1,unexpected:'private'}}),{closes:1});
});
test('a timed-out probe result cannot satisfy or fail a later probe in the same worker',async t=>{
  let reply=true;
  const h=runtimeHarness({onWrite(c,child){
    if(c.op==='launch_buddy')child.later({event:'result',id:c.id,ok:true});
    if(c.op==='snapshot'&&reply)child.later(ack(c.payload));
  }});t.after(()=>h.runtime.stop());await h.connect();await h.clock.advance(6000);reply=false;
  const probes=()=>h.calls.filter(c=>String(c.id).startsWith('link-ping-'));
  for(let i=0;i<60&&probes().length<2;i++)await h.clock.advance(1000);
  assert.equal(probes().length,2);assert.notEqual(probes()[0].id,probes()[1].id);
  h.children[0].event({event:'result',id:probes()[0].id,ok:false});
  assert.equal(h.children[0].killed,0);
  h.children[0].event({event:'result',id:probes()[1].id,ok:false});
  assert.equal(h.children[0].killed,1);
});

test('reconnect clears stale operationError and prior channelLifecycle while preserving firstAnomaly',async t=>{
  const h=runtimeHarness({onWrite(c,child){
    if(c.op==='launch_buddy')child.later({event:'result',id:c.id,ok:true});
    if(c.op==='snapshot'&&h.children.length===1)child.later(ack(c.payload,{
      capabilities:{channelLifecycle:true},
      channelLifecycle:{state:'open',opens:2,closes:1,firstReason:'closed',firstAt:100},
    }));
  }});t.after(()=>h.runtime.stop());
  await h.connect();await h.clock.advance(4000);
  assert.equal(h.state.diagnostics.channelLifecycle.state,'open');
  const first=structuredClone(h.state.diagnostics.firstAnomaly);
  h.children[0].event({event:'error',code:'bluetooth_link_closed',message:'closed'});
  assert.equal(h.state.operationError,'bluetooth_link_closed');
  h.children[0].handlers.onClose({code:1,signal:null});
  await h.clock.advance(3000);
  assert.equal(h.children.length,2);
  assert.equal(h.state.operationError,null);
  assert.equal(h.state.diagnostics.channelLifecycle,null);
  assert.deepEqual(h.state.diagnostics.firstAnomaly,{...first,exitCode:1,signal:null});
});

test('compact ACK negotiation merges sticky fields and falls back to full ACK after timeout',async t=>{
  let drop=false;
  const h=runtimeHarness({onWrite(c,child){
    if(c.op==='launch_buddy')child.later({event:'result',id:c.id,ok:true});
    if(c.op==='ping')child.later({event:'result',id:c.id,ok:true});
    if(c.op==='snapshot'){
      if(drop){drop=false;return;}
      if(c.payload.compactAck){
        child.later({event:'ack',ack:{v:1,type:'ack',session:c.payload.session,seq:c.payload.seq,keepScreen:'on',received:c.payload.seq,mode:'idle',buddyTheme:'chatgpt',settingsRevision:0,settingsApplied:true,drawing:{frames:10+c.payload.seq}}});
      }else{
        child.later(ack(c.payload,{
          appVersion:'0.5.22',keepScreen:'on',buddyTheme:'chatgpt',settingsRevision:0,settingsApplied:true,
          wakeDisplay:{id:c.payload.wakeId,remainingMs:20000,active:false},
          capabilities:{compactAck:true,channelLifecycle:true,activityHold:true},
          pageLifecycle:{created:1,createdAt:1000,visible:1},
          channelLifecycle:{state:'open',opens:1,closes:0},
          drawing:{frames:10,capabilities:{renderer:'native-border'}},
        }));
      }
    }
  }});t.after(()=>h.runtime.stop());
  await h.connect();await h.clock.advance(8000);
  const snaps=()=>h.calls.filter(c=>c.op==='snapshot').map(c=>c.payload);
  assert.equal(snaps()[0].compactAck,undefined);
  assert.ok(snaps().slice(1).some(s=>s.compactAck===true));
  assert.equal(h.state.ack.appVersion,'0.5.22');
  assert.equal(h.state.ack.capabilities.compactAck,true);
  assert.equal(h.state.ack.pageLifecycle.visible,1);
  assert.equal(h.state.ack.drawing.capabilities.renderer,'native-border');

  // After a missed ACK, the retry requests a full ACK instead of compactAck.
  drop=true;
  const before=snaps().length;
  await h.clock.advance(14000);
  const retrySnap=snaps().slice(before).find(s=>s.seq>snaps()[before].seq);
  assert.ok(retrySnap);
  assert.equal(retrySnap.compactAck,undefined);
});

test('hidden idle snapshots throttle to 8 seconds (below band 10 s staleness) and flush immediately when activity starts',async t=>{
  let visible=1;
  const h=runtimeHarness({onWrite(c,child){
    if(c.op==='launch_buddy')child.later({event:'result',id:c.id,ok:true});
    if(c.op==='ping')child.later({event:'result',id:c.id,ok:true});
    if(c.op==='snapshot')child.later(ack(c.payload,{
      keepScreen:visible?'on':'off',mode:c.payload.mode,buddyTheme:'chatgpt',settingsRevision:0,settingsApplied:true,
      wakeDisplay:{id:c.payload.wakeId||null,remainingMs:visible?20000:0,active:false},
      pageLifecycle:{created:1,createdAt:1000,visible},
      capabilities:{compactAck:true,activityHold:true},
    }));
  }});t.after(()=>h.runtime.stop());
  await h.connect();await h.clock.advance(6000);
  visible=0;await h.clock.advance(4000);
  assert.equal(h.state.ack.pageLifecycle.visible,0);
  const countBefore=h.calls.filter(c=>c.op==='snapshot').length;
  const times=[];
  for(let s=0;s<24;s+=2){
    const prev=h.calls.filter(c=>c.op==='snapshot').length;
    await h.clock.advance(2000);
    if(h.calls.filter(c=>c.op==='snapshot').length>prev)times.push(h.clock.now());
  }
  const sentWhileHiddenIdle=h.calls.filter(c=>c.op==='snapshot').length-countBefore;
  assert.equal(sentWhileHiddenIdle,3,'24 s hidden+idle sends 3 heartbeats at 8 s cadence');
  for(let i=1;i<times.length;i++)assert.equal(times[i]-times[i-1],8000);

  // Starting a task bypasses hidden-idle throttling immediately.
  const beforeActivity=h.calls.filter(c=>c.op==='snapshot').length;
  h.activity('working');
  await h.clock.advance(4000);
  assert.ok(h.calls.filter(c=>c.op==='snapshot').length>beforeActivity);
});
