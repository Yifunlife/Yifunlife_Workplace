import assert from 'node:assert/strict';
import fs from 'node:fs';
const original = fs.readFileSync(new URL('./cost-control.js', import.meta.url), 'utf8');
const source = original.replace(/^import .*;\n/, `class SnapshotDatabase {
  reads=0; value={tables:[]};
  snapshot(){this.reads++;return this.value;}
  commit(payload){if(payload.fail)return new Response(null,{status:409});this.value=payload.snapshot;return new Response(null,{status:200});}
  fetch(){return new Response(null,{status:404});}
}\n`);
const {BusinessDatabase,needsAndroidMaintenance,idleMaintenanceDue} = await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const fixture=(name,state)=>({tables:[{name,columns:['id','state'],rows:[['test',state]]}]});
assert.equal(needsAndroidMaintenance({tables:[]}),false);
for(const [table,states] of Object.entries({android_devices:['active'],android_tasks:['queued','running'],android_deliveries:['pending','retry','sending'],android_alerts:['open']})) {
 for(const state of states)assert.equal(needsAndroidMaintenance(fixture(table,state)),true);
 assert.equal(needsAndroidMaintenance(fixture(table,'revoked')),false);
}
assert.equal(idleMaintenanceDue(Date.UTC(2026,11,11,8,0),15),true);
assert.equal(idleMaintenanceDue(Date.UTC(2026,11,11,8,1),15),false);
assert.equal(idleMaintenanceDue(Date.UTC(2026,11,11,8,15),15),true);
assert.throws(()=>idleMaintenanceDue(Date.now(),7));
const db=new BusinessDatabase();
assert.deepEqual(db.snapshot(),{tables:[]});db.snapshot();assert.equal(db.reads,1);
db.commit({fail:true});db.snapshot();assert.equal(db.reads,1);
db.commit({snapshot:fixture('android_devices','active')});assert.equal(db.snapshot().tables[0].name,'android_devices');assert.equal(db.reads,2);
assert.deepEqual(await (await db.fetch(new Request('http://private/maintenance-status'))).json(),{required:true});
const gatewaySource=fs.readFileSync(new URL('./cloudflare/container-worker.js',import.meta.url),'utf8').replace(/^(import|export \{).*\n/gm,'');
let wakes=0,required=false,statusCode=200;
const env={PUBLIC_ORIGIN:'https://fixture.invalid',IDLE_MAINTENANCE_MINUTES:'15',BUSINESS_DATABASE:{getByName(){return{fetch:async()=>Response.json({required},{status:statusCode})}}},WORKPLACE_CONTAINER:{getByName(){return{fetch:async()=>{wakes++;return new Response(null,{status:200})}}}}};
const gatewayStub=`class Container {}\nconst getContainer=(binding)=>binding.getByName();\nconst idleMaintenanceDue=${idleMaintenanceDue.toString()};\n`;
const {default:gateway}=await import('data:text/javascript;base64,'+Buffer.from(gatewayStub+gatewaySource).toString('base64'));
const tick=minute=>gateway.scheduled({scheduledTime:Date.UTC(2026,11,11,8,minute)},env,{});
await tick(1);assert.equal(wakes,0);await tick(15);assert.equal(wakes,1);
required=true;await tick(16);assert.equal(wakes,2);
statusCode=503;await assert.rejects(tick(17),/preflight failed/);assert.equal(wakes,2);
console.log('PASS: idle wakes skipped, 15-minute reporting, active Android minute maintenance, preflight failure, cache reuse, successful commit invalidation, conflict preservation');
