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

test('idleSync pauses hidden-idle snapshots completely and resumes immediately on band hello',async t=>{
  let visible=1;
  const h=runtimeHarness({onWrite(c,child){
    if(c.op==='launch_buddy')child.later({event:'result',id:c.id,ok:true});
    if(c.op==='ping')child.later({event:'result',id:c.id,ok:true});
    if(c.op==='snapshot')child.later(ack(c.payload,{
      keepScreen:visible?'on':'off',mode:c.payload.mode,buddyTheme:'chatgpt',settingsRevision:0,settingsApplied:true,
      wakeDisplay:{id:c.payload.wakeId||null,remainingMs:visible?20000:0,active:false},
      pageLifecycle:{created:1,createdAt:1000,visible},page:0,
      capabilities:{compactAck:true,activityHold:true,maxActivityHoldMs:120000,maxStaleMs:60000,idleSync:true},
    }));
  }});t.after(()=>h.runtime.stop());
  await h.connect();await h.clock.advance(6000);
  visible=0;await h.clock.advance(28000);
  assert.equal(h.state.ack.pageLifecycle.visible,0);
  const beforePause=h.calls.filter(c=>c.op==='snapshot').length;
  await h.clock.advance(120000);
  assert.equal(h.calls.filter(c=>c.op==='snapshot').length,beforePause,'0 snapshots sent over 2 minutes of hidden+idle');

  // Band manual reopen sends hello -> immediate full-ACK snapshot on next tick.
  visible=1;
  h.children[0].event({event:'ack',ack:{v:1,type:'hello',visible:1}});
  await h.clock.advance(2000);
  const snaps=h.calls.filter(c=>c.op==='snapshot').map(c=>c.payload);
  assert.equal(snaps.length,beforePause+1);
  assert.equal(snaps.at(-1).compactAck,undefined,'hello sync requests a full ACK');
  assert.equal(h.state.ack.pageLifecycle.visible,1);
});

test('steady pet page throttles to 24 s with staleMs 60000, flushes state changes immediately, and keeps page 1 at 2 s',async t=>{
  let page=0;
  const h=runtimeHarness({onWrite(c,child){
    if(c.op==='launch_buddy')child.later({event:'result',id:c.id,ok:true});
    if(c.op==='ping')child.later({event:'result',id:c.id,ok:true});
    if(c.op==='snapshot'){
      if(c.payload.page!=null)page=c.payload.page;
      child.later(ack(c.payload,{
        keepScreen:'on',mode:c.payload.mode,buddyTheme:'chatgpt',settingsRevision:0,settingsApplied:true,page,
        wakeDisplay:{id:c.payload.wakeId||'w1',remainingMs:120000,active:c.payload.activityHoldMs>0},
        pageLifecycle:{created:1,createdAt:1000,visible:1},
        capabilities:{compactAck:true,activityHold:true,maxActivityHoldMs:120000,activityRing:true,maxStaleMs:60000,idleSync:true,page:true},
      }));
    }
  }});t.after(()=>h.runtime.stop());
  await h.runtime.dispatch({op:'configure',settings:{activityKeepAwake:true}});
  await h.connect();await h.clock.advance(6000);
  h.activity('thinking','a');await h.clock.advance(4000);
  const times=[];
  for(let s=0;s<48;s+=2){
    const prev=h.calls.filter(c=>c.op==='snapshot').length;
    await h.clock.advance(2000);
    if(h.calls.filter(c=>c.op==='snapshot').length>prev)times.push(h.clock.now());
  }
  assert.equal(times.length,2,'48 s steady pet page sends 2 snapshots at exact 24 s cadence');
  assert.equal(times[1]-times[0],24000);
  const latest=h.calls.filter(c=>c.op==='snapshot').at(-1).payload;
  assert.equal(latest.staleMs,60000);

  // An in-place second task arriving 20 s after the last steady ACK does not force a relaunch.
  const launchesBefore=h.calls.filter(c=>c.op==='launch_buddy').length;
  await h.clock.advance(20000);
  h.activity('working','b');
  await h.clock.advance(2000);
  assert.equal(h.calls.filter(c=>c.op==='launch_buddy').length,launchesBefore,'fresh steady display uses snapshot wake');
  assert.equal(h.calls.filter(c=>c.op==='snapshot').at(-1).payload.mode,'working');

  // Switching to resource monitor page 1 resumes 2 s sampling cadence.
  await h.runtime.dispatch({op:'show_page',page:1,request:'p1'});
  await h.clock.advance(4000);
  assert.equal(h.state.ack.page,1);
  const p1Start=h.calls.filter(c=>c.op==='snapshot').length;
  await h.clock.advance(10000);
  assert.equal(h.calls.filter(c=>c.op==='snapshot').length-p1Start,5,'page 1 updates every 2 s');
});

test('proactive hidden-idle recycle waits for idle debounce, preserves capabilities, and stays quiet below foreground ceiling',async t=>{
  let visible=1,received=205,exitCount=0;
  const h=runtimeHarness({onWrite(c,child){
    if(c.op==='launch_buddy')child.later({event:'result',id:c.id,ok:true});
    if(c.op==='ping')child.later({event:'result',id:c.id,ok:true});
    if(c.op==='snapshot'){
      received++;
      if(c.payload.command==='exit'){
        exitCount++;
        child.later(ack(c.payload,{exitReady:true,keepScreen:'off',received}));
        return;
      }
      child.later(ack(c.payload,{
        exitReady:true,keepScreen:visible?'on':'off',mode:c.payload.mode,buddyTheme:c.payload.buddyTheme||'chatgpt',settingsRevision:c.payload.settingsRevision??0,settingsApplied:true,
        received,page:0,drawing:{frames:5000},
        wakeDisplay:{id:c.payload.wakeId||null,remainingMs:visible?20000:0,active:false},
        pageLifecycle:{created:1,createdAt:1000,visible},
        capabilities:{compactAck:true,activityHold:true,maxActivityHoldMs:120000,maxStaleMs:60000,idleSync:true,themes:['gemini','chatgpt','claude','deepseek']},
      }));
    }
  }});t.after(()=>h.runtime.stop());
  await h.connect();await h.clock.advance(30000);
  // While visible above hidden threshold (200) but below foreground ceiling (450), Buddy is not recycled.
  assert.ok(h.state.ack.received>=200&&h.state.ack.received<450);
  assert.equal(exitCount,0,'visible page below foreground ceiling must not be recycled');

  // Once hidden and idle, it waits out the 15 s idle debounce before sending command:exit.
  visible=0;
  for(let s=0;s<30&&h.state.ack.pageLifecycle.visible!==0;s+=2)await h.clock.advance(2000);
  assert.equal(h.state.ack.pageLifecycle.visible,0);
  await h.clock.advance(12000);
  assert.equal(exitCount,0,'must not recycle before 15 s idle debounce');
  await h.clock.advance(6000);
  assert.equal(exitCount,1);
  assert.equal(h.state.connection,'standby');
  assert.equal(h.state.diagnostics.pageRecycles,1);
  assert.equal(h.state.diagnostics.phase,'page_recycled');
  assert.equal(h.state.diagnostics.ackTimeouts,0);
  assert.equal(h.state.diagnostics.firstAnomaly,null);
  assert.ok(h.state.ack?.capabilities?.themes?.includes('gemini'),'recycle standby preserves advertised capabilities');
  assert.ok(Number.isFinite(h.state.lastAckAt),'recycle standby preserves lastAckAt');

  // Quiet recycled standby emits 0 periodic snapshots over 5 minutes.
  const snapsAfterRecycle=h.calls.filter(c=>c.op==='snapshot').length;
  await h.clock.advance(300000);
  assert.equal(h.calls.filter(c=>c.op==='snapshot').length,snapsAfterRecycle);

  // Capability-gated theme change while in page_recycled standby is accepted and wakes Buddy cleanly.
  visible=1;received=0;
  const launchesBefore=h.calls.filter(c=>c.op==='launch_buddy').length;
  await h.runtime.dispatch({op:'configure',settings:{buddyTheme:'gemini',revision:1},request:'theme-after-recycle'});
  await h.clock.advance(4000);
  assert.equal(h.calls.filter(c=>c.op==='launch_buddy').length,launchesBefore+1);
  assert.equal(h.state.connection,'connected');
  assert.equal(h.state.operation?.status,'done');
  assert.equal(h.state.ack?.buddyTheme,'gemini');
});

test('a competing activity wake during proactive recycle waits for 8 s exit teardown settle before launching',async t=>{
  let visible=1,received=210,deferExitAck=null;
  const h=runtimeHarness({onWrite(c,child){
    if(c.op==='launch_buddy')child.later({event:'result',id:c.id,ok:true});
    if(c.op==='ping')child.later({event:'result',id:c.id,ok:true});
    if(c.op==='snapshot'){
      if(c.payload.command==='exit'){deferExitAck=()=>child.event(ack(c.payload,{exitReady:true,keepScreen:'off',received:++received}));return;}
      child.later(ack(c.payload,{
        exitReady:true,keepScreen:visible?'on':'off',mode:c.payload.mode,buddyTheme:'chatgpt',settingsRevision:0,settingsApplied:true,
        received:++received,page:0,drawing:{frames:5000},
        wakeDisplay:{id:c.payload.wakeId||null,remainingMs:visible?20000:0,active:false},
        pageLifecycle:{created:1,createdAt:1000,visible},
        capabilities:{compactAck:true,activityHold:true,maxActivityHoldMs:120000,maxStaleMs:60000,idleSync:true},
      }));
    }
  }});t.after(()=>h.runtime.stop());
  await h.connect();await h.clock.advance(6000);
  visible=0;await h.clock.advance(44000);
  assert.ok(deferExitAck,'recycle exit should be in flight after idle debounce');
  const launchesBefore=h.calls.filter(c=>c.op==='launch_buddy').length;

  // Task arrives while exit is still in flight -> must not race launch_buddy yet.
  h.activity('working');
  await h.clock.advance(500);
  assert.equal(h.calls.filter(c=>c.op==='launch_buddy').length,launchesBefore);

  // Band ACKs exit -> waits 8 s teardown settle before launching fresh page.
  visible=1;received=0;
  deferExitAck();
  await h.clock.advance(7999);
  assert.equal(h.calls.filter(c=>c.op==='launch_buddy').length,launchesBefore);
  await h.clock.advance(1);
  assert.equal(h.calls.filter(c=>c.op==='launch_buddy').length,launchesBefore+1);
  await h.clock.advance(4000);
  assert.equal(h.state.connection,'connected');
});

test('hello arriving while an older snapshot is in flight is not swallowed by the older ACK',async t=>{
  let visible=0,holdAck=null;
  const h=runtimeHarness({onWrite(c,child){
    if(c.op==='launch_buddy')child.later({event:'result',id:c.id,ok:true});
    if(c.op==='ping')child.later({event:'result',id:c.id,ok:true});
    if(c.op==='snapshot'){
      if(holdAck==='next'){
        const payload=c.payload;
        holdAck=()=>child.event(ack(payload,{
          keepScreen:'off',mode:'idle',buddyTheme:'chatgpt',settingsRevision:0,settingsApplied:true,page:0,
          wakeDisplay:{id:null,remainingMs:0,active:false},
          pageLifecycle:{created:1,createdAt:1000,visible:0},
          capabilities:{compactAck:true,activityHold:true,maxActivityHoldMs:120000,maxStaleMs:60000,idleSync:true},
        }));
        return;
      }
      child.later(ack(c.payload,{
        keepScreen:visible?'on':'off',mode:c.payload.mode,buddyTheme:'chatgpt',settingsRevision:0,settingsApplied:true,page:0,
        wakeDisplay:{id:c.payload.wakeId||null,remainingMs:visible?20000:0,active:false},
        pageLifecycle:{created:1,createdAt:1000,visible},
        capabilities:{compactAck:true,activityHold:true,maxActivityHoldMs:120000,maxStaleMs:60000,idleSync:true},
      }));
    }
  }});t.after(()=>h.runtime.stop());
  visible=1;await h.connect();await h.clock.advance(6000);
  // Hold the next steady snapshot in flight while band hides and then immediately reopens with hello.
  holdAck='next';
  await h.clock.advance(26000);
  assert.equal(typeof holdAck,'function');
  const snapsAtFlight=h.calls.filter(c=>c.op==='snapshot').length;
  visible=1;
  h.children[0].event({event:'ack',ack:{v:1,type:'hello',visible:1}});
  // Older ACK reports visible: 0; syncRequested must survive and send a fresh full-ACK snapshot on next tick.
  holdAck();
  holdAck=null;
  await h.clock.advance(2000);
  const snaps=h.calls.filter(c=>c.op==='snapshot').map(c=>c.payload);
  assert.equal(snaps.length,snapsAtFlight+1);
  assert.equal(snaps.at(-1).compactAck,undefined);
  assert.equal(h.state.ack.pageLifecycle.visible,1);
});

test('install requested during proactive recycle settle waits for teardown before starting transfer',async t=>{
  let visible=1,received=210;
  const h=runtimeHarness({onWrite(c,child){
    if(c.op==='launch_buddy')child.later({event:'result',id:c.id,ok:true});
    if(c.op==='ping')child.later({event:'result',id:c.id,ok:true});
    if(c.op==='snapshot'){
      if(c.payload.command==='exit'){child.later(ack(c.payload,{exitReady:true,keepScreen:'off',received:++received}));return;}
      child.later(ack(c.payload,{
        exitReady:true,keepScreen:visible?'on':'off',mode:c.payload.mode,buddyTheme:'chatgpt',settingsRevision:0,settingsApplied:true,
        received:++received,page:0,drawing:{frames:5000},
        wakeDisplay:{id:c.payload.wakeId||null,remainingMs:visible?20000:0,active:false},
        pageLifecycle:{created:1,createdAt:1000,visible},
        capabilities:{compactAck:true,activityHold:true,maxActivityHoldMs:120000,maxStaleMs:60000,idleSync:true},
      }));
    }
  }});t.after(()=>h.runtime.stop());
  await h.connect();await h.clock.advance(6000);
  visible=0;await h.clock.advance(44000);
  assert.equal(h.state.diagnostics.pageRecycles,1,'recycle ACKed and settle timer active');
  await h.runtime.dispatch({op:'install'});
  await h.clock.advance(1999);
  assert.equal(h.calls.filter(c=>c.op==='install').length,0,'transfer waits for teardown settle');
  await h.clock.advance(1);
  assert.equal(h.calls.filter(c=>c.op==='install').length,1);
});

test('idle standby probes back off progressively from 30 s up to 5 minutes and reset on activity',async t=>{
  let reply=true;
  const h=runtimeHarness({onWrite(c,child){
    if(c.op==='launch_buddy')child.later({event:'result',id:c.id,ok:true});
    if(c.op==='ping')child.later({event:'result',id:c.id,ok:true});
    if(c.op==='snapshot'&&reply)child.later(ack(c.payload,{keepScreen:'on',wakeDisplay:{id:c.payload.wakeId,remainingMs:20000}}));
  }});t.after(()=>h.runtime.stop());
  await h.connect();await h.clock.advance(6000);
  reply=false;
  const snapTimes=[];
  for(let s=0;s<600;s+=2){
    const prev=h.calls.filter(c=>c.op==='snapshot').length;
    await h.clock.advance(2000);
    if(h.calls.filter(c=>c.op==='snapshot').length>prev)snapTimes.push(h.clock.now());
  }
  // Over 10 minutes of idle standby: initial timeout -> +2s -> +30s -> +60s -> +120s -> +240s -> capped 300s (far fewer than 16 probes at 38 s).
  assert.ok(snapTimes.length<=7,`expected progressive backoff (<=7 probes in 10 min), got ${snapTimes.length}`);
  const gaps=snapTimes.slice(1).map((t,i)=>t-snapTimes[i]);
  assert.ok(gaps.at(-1)>=120000,`expected later probe gap >=120 s, got ${gaps}`);
});

test('silent configure without revision bump breaks hiddenIdle to sync changed settings and pause clears pending hello',async t=>{
  let visible=1;
  const h=runtimeHarness({onWrite(c,child){
    if(c.op==='launch_buddy')child.later({event:'result',id:c.id,ok:true});
    if(c.op==='ping')child.later({event:'result',id:c.id,ok:true});
    if(c.op==='snapshot')child.later(ack(c.payload,{
      keepScreen:visible?'on':'off',mode:c.payload.mode,buddyTheme:'chatgpt',settingsRevision:0,settingsApplied:true,page:0,
      powerSaving:c.payload.powerSaving===true,
      wakeDisplay:{id:c.payload.wakeId||null,remainingMs:visible?20000:0,active:false},
      pageLifecycle:{created:1,createdAt:1000,visible},
      capabilities:{compactAck:true,activityHold:true,maxActivityHoldMs:120000,maxStaleMs:60000,idleSync:true,powerSaving:true},
    }));
  }});t.after(()=>h.runtime.stop());
  await h.connect();await h.clock.advance(6000);
  visible=0;await h.clock.advance(28000);
  assert.equal(h.state.ack.pageLifecycle.visible,0);
  const idleCount=h.calls.filter(c=>c.op==='snapshot').length;
  await h.clock.advance(60000);
  assert.equal(h.calls.filter(c=>c.op==='snapshot').length,idleCount);

  // Silent configure without request/revision bump still flushes once then re-enters hiddenIdle.
  await h.runtime.dispatch({op:'configure',settings:{powerSaving:true}});
  await h.clock.advance(2000);
  const afterConfig=h.calls.filter(c=>c.op==='snapshot');
  assert.equal(afterConfig.length,idleCount+1);
  assert.equal(afterConfig.at(-1).payload.powerSaving,true);
  await h.clock.advance(60000);
  assert.equal(h.calls.filter(c=>c.op==='snapshot').length,idleCount+1,'returns to quiet hiddenIdle once ACKed');

  // Pausing clears a queued hello syncRequested so resuming while still hidden+idle does not replay it.
  h.children[0].event({event:'ack',ack:{v:1,type:'hello',visible:1}});
  await h.runtime.dispatch({op:'pause',value:true});
  await h.clock.advance(6000);
  assert.equal(h.calls.filter(c=>c.op==='snapshot').length,idleCount+1);
  await h.runtime.dispatch({op:'pause',value:false});
  await h.clock.advance(10000);
  assert.equal(h.calls.filter(c=>c.op==='snapshot').length,idleCount+1,'pre-pause hello must not replay on resume');
});

test('hidden-idle recycle triggers on rendered frames even with low received count and cancels on brief hide',async t=>{
  let visible=1,received=40,frames=22000,exitCount=0;
  const h=runtimeHarness({onWrite(c,child){
    if(c.op==='launch_buddy')child.later({event:'result',id:c.id,ok:true});
    if(c.op==='ping')child.later({event:'result',id:c.id,ok:true});
    if(c.op==='snapshot'){
      received++;
      if(c.payload.command==='exit'){exitCount++;child.later(ack(c.payload,{exitReady:true,keepScreen:'off',received}));return;}
      child.later(ack(c.payload,{
        exitReady:true,keepScreen:visible?'on':'off',mode:c.payload.mode,buddyTheme:'chatgpt',settingsRevision:0,settingsApplied:true,
        received,page:0,drawing:{frames},
        wakeDisplay:{id:c.payload.wakeId||null,remainingMs:visible?20000:0,active:false},
        pageLifecycle:{created:1,createdAt:1000,visible},
        capabilities:{compactAck:true,activityHold:true,maxActivityHoldMs:120000,maxStaleMs:60000,idleSync:true},
      }));
    }
  }});t.after(()=>h.runtime.stop());
  await h.connect();await h.clock.advance(6000);
  visible=0;await h.clock.advance(28000);
  assert.equal(h.state.ack.pageLifecycle.visible,0);
  // Task arriving after only 8 s of hidden idle cancels debounce without recycling.
  await h.clock.advance(8000);
  assert.equal(exitCount,0);
  visible=1;h.activity('thinking','a');
  await h.clock.advance(12000);
  assert.equal(exitCount,0);
  // Ending the task and staying hidden+idle >= 15 s triggers frames-based recycle even with received < 200.
  h.activity('completed','a');
  await h.clock.advance(8000);
  visible=0;
  for(let s=0;s<30&&h.state.ack.pageLifecycle.visible!==0;s+=2)await h.clock.advance(2000);
  assert.equal(h.state.ack.pageLifecycle.visible,0);
  await h.clock.advance(12000);
  assert.equal(exitCount,0,'must not recycle before 15 s idle debounce');
  await h.clock.advance(6000);
  assert.equal(exitCount,1);
  assert.equal(h.state.diagnostics.pageRecycles,1);
  assert.equal(h.state.connection,'standby');
});

test('foreground safety recycle exits and automatically relaunches long-running active pet pages without blind snapshots or loops',async t=>{
  let page=0,received=150,frames=40000,createdAt=1000,exitCount=0,resetOnExit=true;
  const h=runtimeHarness({onWrite(c,child){
    if(c.op==='launch_buddy')child.later({event:'result',id:c.id,ok:true});
    if(c.op==='ping')child.later({event:'result',id:c.id,ok:true});
    if(c.op==='snapshot'){
      if(c.payload.page!=null)page=c.payload.page;
      if(c.payload.command==='exit'){
        exitCount++;
        child.later(ack(c.payload,{exitReady:true,keepScreen:'off',received:++received}));
        if(resetOnExit){received=0;frames=10;createdAt+=10000;}
        return;
      }
      child.later(ack(c.payload,{
        exitReady:true,keepScreen:'on',mode:c.payload.mode,buddyTheme:'chatgpt',settingsRevision:0,settingsApplied:true,
        received:++received,page,drawing:{frames},
        wakeDisplay:{id:c.payload.wakeId||'w1',remainingMs:120000,active:c.payload.activityHoldMs>0},
        pageLifecycle:{created:1,createdAt,visible:1},
        capabilities:{compactAck:true,activityHold:true,maxActivityHoldMs:120000,maxStaleMs:60000,idleSync:true,page:true},
      }));
    }
  }});t.after(()=>h.runtime.stop());
  await h.runtime.dispatch({op:'configure',settings:{activityKeepAwake:true}});
  // Idle visible pet page (no active sessions) is not abruptly force-exited while glanced at.
  await h.connect();await h.clock.advance(6000);
  assert.equal(exitCount,0,'idle visible pet page waits for natural hide rather than abrupt foreground exit');
  // Resource page (page 1) does not trigger foreground safety recycle while user is viewing metrics.
  page=1;
  h.activity('working','a');
  await h.clock.advance(12000);
  assert.equal(exitCount,0,'resource page must not trigger foreground recycle');

  // Switching back to pet page 0 with frames >= 40000 triggers exit -> 8 s settle -> automatic relaunch.
  page=0;
  const launchesBefore=h.calls.filter(c=>c.op==='launch_buddy').length;
  await h.clock.advance(4000);
  assert.equal(exitCount,1,'foreground safety recycle sends command:exit once');
  assert.equal(h.state.connection,'standby');
  assert.equal(h.state.diagnostics.pageRecycles,1);
  assert.equal(h.state.diagnostics.phase,'page_recycled');
  const snapsAtStandby=h.calls.filter(c=>c.op==='snapshot').length;
  await h.clock.advance(7999);
  assert.equal(h.calls.filter(c=>c.op==='launch_buddy').length,launchesBefore,'waits 8 s settle before relaunching');
  assert.equal(h.calls.filter(c=>c.op==='snapshot').length,snapsAtStandby,'sends 0 blind snapshots to exited page');
  await h.clock.advance(1);
  assert.equal(h.calls.filter(c=>c.op==='launch_buddy').length,launchesBefore+1,'relaunches fresh Buddy page for active task');
  await h.clock.advance(4000);
  assert.equal(h.state.connection,'connected');
  assert.equal(h.state.ack.received,1);
  assert.equal(h.state.diagnostics.ackTimeouts,0);
  assert.equal(h.state.diagnostics.firstAnomaly,null);

  // Anti-loop cooldown: if a stubborn page retains the same pageCreatedAt and high frames, it does not loop exits.
  resetOnExit=false;frames=40005;
  await h.clock.advance(26000);
  assert.equal(exitCount,2);
  await h.clock.advance(15000);
  assert.equal(h.state.connection,'connected');
  await h.clock.advance(60000);
  assert.equal(exitCount,2,'cooldown prevents exit/relaunch loop on unchanged page');
});

test('foreground recycle retries once after a dropped relaunch and enters quiet standby if retry also fails',async t=>{
  let received=150,frames=100,createdAt=1000,dropLaunches=0,appAlive=true;
  const h=runtimeHarness({onWrite(c,child){
    if(c.op==='launch_buddy'){
      child.later({event:'result',id:c.id,ok:true});
      if(dropLaunches>0){dropLaunches--;}
      else{appAlive=true;received=0;frames=5;createdAt+=10000;}
    }
    if(c.op==='ping')child.later({event:'result',id:c.id,ok:true});
    if(c.op==='snapshot'){
      if(c.payload.command==='exit'){
        appAlive=false;
        child.later(ack(c.payload,{exitReady:true,keepScreen:'off',received:++received}));
        return;
      }
      if(!appAlive)return;
      child.later(ack(c.payload,{
        exitReady:true,keepScreen:'on',mode:c.payload.mode,buddyTheme:'chatgpt',settingsRevision:0,settingsApplied:true,
        received:++received,page:0,drawing:{frames},
        wakeDisplay:{id:c.payload.wakeId||'w1',remainingMs:120000,active:c.payload.activityHoldMs>0},
        pageLifecycle:{created:1,createdAt,visible:1},
        capabilities:{compactAck:true,activityHold:true,maxActivityHoldMs:120000,maxStaleMs:60000,idleSync:true,page:true},
      }));
    }
  }});t.after(()=>h.runtime.stop());
  await h.runtime.dispatch({op:'configure',settings:{activityKeepAwake:true}});
  await h.connect();
  h.activity('thinking','a');
  await h.clock.advance(14000);
  assert.equal(h.state.connection,'connected');
  assert.equal(h.state.diagnostics.pageRecycles,0);

  // Drop the first post-recycle launch_buddy; the single bounded retry must recover cleanly.
  frames=40000;dropLaunches=1;
  for(let s=0;s<40&&h.state.diagnostics.pageRecycles<1;s+=2)await h.clock.advance(2000);
  assert.equal(h.state.diagnostics.pageRecycles,1);
  assert.equal(h.state.connection,'standby');
  const launchesAfterExit=h.calls.filter(c=>c.op==='launch_buddy').length;
  await h.clock.advance(7999);
  assert.equal(h.calls.filter(c=>c.op==='launch_buddy').length,launchesAfterExit,'waits 8 s settle before relaunching');
  await h.clock.advance(1);
  assert.equal(h.calls.filter(c=>c.op==='launch_buddy').length,launchesAfterExit+1,'first relaunch after 8 s settle');
  // Wake deadline expires at 15 s with no_response -> must stop blind snapshots and wait 8 s before 1 bounded retry.
  await h.clock.advance(15000);
  assert.equal(h.state.connection,'standby');
  const snapsAtBackoff=h.calls.filter(c=>c.op==='snapshot').length;
  await h.clock.advance(7999);
  assert.equal(h.calls.filter(c=>c.op==='snapshot').length,snapsAtBackoff,'sends 0 blind snapshots during retry backoff');
  assert.equal(h.calls.filter(c=>c.op==='launch_buddy').length,launchesAfterExit+1);
  await h.clock.advance(1);
  assert.equal(h.calls.filter(c=>c.op==='launch_buddy').length,launchesAfterExit+2,'bounded single retry fires at +8 s');
  await h.clock.advance(4000);
  assert.equal(h.state.connection,'connected');
  assert.equal(h.state.ack.received,1);

  // If BOTH relaunch attempts are dropped, runtime stays in quiet standby instead of looping ack_timeouts.
  frames=40010;dropLaunches=2;
  for(let s=0;s<40&&h.state.diagnostics.pageRecycles<2;s+=2)await h.clock.advance(2000);
  assert.equal(h.state.diagnostics.pageRecycles,2);
  const launchesAtSecondExit=h.calls.filter(c=>c.op==='launch_buddy').length;
  // 8 s settle + 15 s wake timeout + 8 s retry backoff + 15 s retry timeout = 46 s.
  await h.clock.advance(46000);
  assert.equal(h.calls.filter(c=>c.op==='launch_buddy').length,launchesAtSecondExit+2,'attempts initial relaunch + 1 retry only');
  assert.equal(h.state.connection,'standby');
  const snapsAtQuiet=h.calls.filter(c=>c.op==='snapshot').length;
  const timeoutsAtQuiet=h.state.diagnostics.ackTimeouts;
  await h.clock.advance(60000);
  assert.equal(h.calls.filter(c=>c.op==='snapshot').length,snapsAtQuiet,'stays quiet in standby with 0 blind snapshots');
  assert.equal(h.state.diagnostics.ackTimeouts,timeoutsAtQuiet,'no ack_timeout storm after exhausted retry');
  assert.equal(h.calls.filter(c=>c.op==='launch_buddy').length,launchesAtSecondExit+2,'never loops relaunches');

  // A subsequent real activity event immediately wakes Buddy again.
  h.activity('working','b');
  await h.clock.advance(4000);
  assert.equal(h.state.connection,'connected');
  assert.equal(h.state.ack.received,1);
});

test('pause cancels a pending foreground recycle retry and failed launch_buddy result stays quiet',async t=>{
  let received=150,frames=100,failLaunch=false,appAlive=true;
  const h=runtimeHarness({onWrite(c,child){
    if(c.op==='launch_buddy'){
      if(failLaunch)child.later({event:'result',id:c.id,ok:false,code:'app_launch_failed'});
      else{appAlive=true;received=0;frames=5;child.later({event:'result',id:c.id,ok:true});}
    }
    if(c.op==='ping')child.later({event:'result',id:c.id,ok:true});
    if(c.op==='snapshot'){
      if(c.payload.command==='exit'){appAlive=false;child.later(ack(c.payload,{exitReady:true,keepScreen:'off',received:++received}));return;}
      if(!appAlive)return;
      child.later(ack(c.payload,{
        exitReady:true,keepScreen:'on',mode:c.payload.mode,buddyTheme:'chatgpt',settingsRevision:0,settingsApplied:true,
        received:++received,page:0,drawing:{frames},
        wakeDisplay:{id:c.payload.wakeId||'w1',remainingMs:120000,active:c.payload.activityHoldMs>0},
        pageLifecycle:{created:1,createdAt:1000,visible:1},
        capabilities:{compactAck:true,activityHold:true,maxActivityHoldMs:120000,maxStaleMs:60000,idleSync:true,page:true},
      }));
    }
  }});t.after(()=>h.runtime.stop());
  await h.runtime.dispatch({op:'configure',settings:{activityKeepAwake:true}});
  await h.connect();
  h.activity('thinking','a');
  await h.clock.advance(14000);
  assert.equal(h.state.connection,'connected');

  frames=40000;failLaunch=true;
  for(let s=0;s<40&&h.state.diagnostics.pageRecycles<1;s+=2)await h.clock.advance(2000);
  assert.equal(h.state.diagnostics.pageRecycles,1);
  const launchesAfterExit=h.calls.filter(c=>c.op==='launch_buddy').length;
  await h.clock.advance(8000);
  assert.equal(h.calls.filter(c=>c.op==='launch_buddy').length,launchesAfterExit+1);
  // Immediately after failed launch_buddy result, runtime must stay quiet (0 blind snapshots).
  const snapsAfterFail=h.calls.filter(c=>c.op==='snapshot').length;
  await h.clock.advance(4000);
  assert.equal(h.calls.filter(c=>c.op==='snapshot').length,snapsAfterFail);
  // Pausing before the 8 s retry backoff expires cancels the scheduled retry so it never fires.
  await h.runtime.dispatch({op:'pause',value:true});
  await h.clock.advance(20000);
  assert.equal(h.calls.filter(c=>c.op==='launch_buddy').length,launchesAfterExit+1,'pause cancels pending recycle retry');
});
