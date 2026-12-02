import test,{after,beforeEach} from "node:test";
import assert from "node:assert/strict";
import {databasePool} from "../../lib/database.js";
import {clearPreparedDocumentCache,readPreparedDocuments,encodePreparedDocuments} from "../../lib/prepared-source-store.js";
Object.assign(process.env,{
  BETTER_AUTH_URL:"http://127.0.0.1:3000",GOOGLE_DRIVE_CLIENT_ID:"test.apps.googleusercontent.com",
  GOOGLE_DRIVE_CLIENT_SECRET:"test-client-secret",GOOGLE_DRIVE_TOKEN_ENCRYPTION_KEY:"unit-test-stable-cache-key-1234567890",
  GOOGLE_DRIVE_ALLOWED_EMAIL:"test@example.com",GOOGLE_DRIVE_ROOT_FOLDER_ID:"fixture_root_12345",
});
after(()=>databasePool.end());
beforeEach(()=>clearPreparedDocumentCache());
const row=(owner="42",revision="one")=>({owner_id:owner,binding:"fixture-binding",checked_at:"2026-12-01T01:00:00.000Z",snapshot_revision:"2026-12-01 01:00:00+00",sync_info:{corpusRevision:revision}});
const documents=owner=>[{id:"fixture_"+owner,path:"Company / Approved",text:"Synthetic facts for owner "+owner}];
const encrypted=metadata=>({owner_id:metadata.owner_id,binding:metadata.binding,encrypted_documents:encodePreparedDocuments(metadata.owner_id,metadata.binding,documents(metadata.owner_id))});
const gate=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
test("simultaneous cold-cache reads issue one bounded query with exact revision checks",async t=>{
  const metadata=row(),held=gate();let calls=0;
  t.mock.method(databasePool,"query",async query=>{
    calls++;assert.equal(query.query_timeout,45000);
    assert.deepEqual(query.values,[metadata.owner_id,metadata.binding,metadata.snapshot_revision]);
    assert.match(query.text,/failure_code IS NULL/);
    await held.promise;return {rows:[encrypted(metadata)]};
  });
  const requests=Array.from({length:12},()=>readPreparedDocuments(metadata));
  assert.equal(calls,1);held.resolve();
  for(const result of await Promise.all(requests))assert.deepEqual(result,documents("42"));
  await readPreparedDocuments(metadata);assert.equal(calls,1);
});
test("different owners and checked snapshots cannot share an in-flight result",async t=>{
  const held=gate();let calls=0;
  t.mock.method(databasePool,"query",async query=>{
    calls++;await held.promise;return {rows:[encrypted({...row(query.values[0]),snapshot_revision:query.values[2]})]};
  });
  const first=readPreparedDocuments(row("42"));
  const other=readPreparedDocuments(row("43"));
  const changed=readPreparedDocuments({...row("42"),snapshot_revision:"2026-12-01 01:01:00+00"});
  assert.equal(calls,3);held.resolve();
  assert.deepEqual(await first,documents("42"));assert.deepEqual(await other,documents("43"));assert.deepEqual(await changed,documents("42"));
});
test("a failed shared read is not cached and the next request can recover",async t=>{
  let calls=0;
  t.mock.method(databasePool,"query",async()=>{calls++;if(calls===1)throw Object.assign(new Error("Synthetic timeout"),{code:"ETIMEDOUT"});return {rows:[encrypted(row())]};});
  const failed=await Promise.allSettled([readPreparedDocuments(row()),readPreparedDocuments(row())]);
  assert.equal(calls,1);assert.ok(failed.every(result=>result.status==="rejected"));
  assert.deepEqual(await readPreparedDocuments(row()),documents("42"));assert.equal(calls,2);
});
test("clearing the cache during a read prevents completion from repopulating it",async t=>{
  const held=gate();let calls=0;
  t.mock.method(databasePool,"query",async()=>{calls++;if(calls===1)await held.promise;return {rows:[encrypted(row())]};});
  const first=readPreparedDocuments(row());assert.equal(calls,1);
  clearPreparedDocumentCache();held.resolve();await first;
  await readPreparedDocuments(row());assert.equal(calls,2);
});
test("the encryption key remains part of the decoded cache identity",async t=>{
  let calls=0;t.mock.method(databasePool,"query",async()=>{calls++;return {rows:[encrypted(row())]};});
  await readPreparedDocuments(row());
  const old=process.env.GOOGLE_DRIVE_TOKEN_ENCRYPTION_KEY;
  try{process.env.GOOGLE_DRIVE_TOKEN_ENCRYPTION_KEY="different-unit-test-stable-key-1234567890";await readPreparedDocuments(row());assert.equal(calls,2);}
  finally{process.env.GOOGLE_DRIVE_TOKEN_ENCRYPTION_KEY=old;}
});
