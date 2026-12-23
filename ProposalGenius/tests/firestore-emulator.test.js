'use strict';
const { test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { generateKeyPairSync, randomUUID } = require('node:crypto');
const endpoint = process.env.FIRESTORE_EMULATOR_HOST;
assert.match(endpoint || '', /^(127\.0\.0\.1|localhost):[0-9]+$/, 'Required isolated loopback Firestore emulator');
process.env.NODE_ENV = 'test';
process.env.GCLOUD_PROJECT = 'demo-agency-release-qa';
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
process.env.FIREBASE_SERVICE_ACCOUNT = JSON.stringify({
    project_id: process.env.GCLOUD_PROJECT,
    client_email: 'test@demo-agency-release-qa.iam.gserviceaccount.com',
    private_key: privateKey.export({ format: 'pem', type: 'pkcs8' })
});
for (const key of ['GEMINI_API_KEY', 'BREVO_API_KEY', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET']) delete process.env[key];
const app = require('../server');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore } = require('firebase-admin/firestore');
const { deleteApp, getApp } = require('firebase-admin/app');
const db = getFirestore();
const first = 'qa-a-' + randomUUID();
const second = 'qa-b-' + randomUUID();
let server, origin;
before(async () => {
    mock.method(getAuth(), 'verifyIdToken', async token => {
        if (![first, second].includes(token)) throw new Error('invalid test token');
        return { uid: token, email: token + '@example.test' };
    });
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = 'http://127.0.0.1:' + server.address().port;
});
after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    await db.terminate();
    await deleteApp(getApp());
    mock.restoreAll();
});
async function call(path, user, body) {
    const headers = { Authorization: 'Bearer ' + user };
    if (body) headers['Content-Type'] = 'application/json';
    const r = await fetch(origin + path, { method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined, headers });
    return { status: r.status, data: await r.json() };
}
const input = { documentType:'invoice', clientName:'Synthetic test', projectGoals:'One invoice', budget:'100 EUR', language:'en' };
test('real Firestore transactions: profile initialization, race, reopen, isolation, repeated export', async () => {
    const profiles = await Promise.all([call('/api/user/profile',first),call('/api/user/profile',first),call('/api/user/profile',second)]);
    assert.ok(profiles.every(r => r.status === 200),JSON.stringify(profiles));
    const attempts = await Promise.all([call('/api/generate',first,input), call('/api/generate',first,input)]);
    assert.deepEqual(attempts.map(r=>r.status).sort(),[200,403],JSON.stringify(attempts));
    const opened = await call('/api/private-documents/invoice',first);
    assert.equal(opened.status,200);
    assert.equal(opened.data.document.clientName,'Synthetic test');
    assert.equal((await call('/api/private-documents/invoice',second)).status,404);
    assert.equal((await call('/api/generate',second,input)).status,200);
    assert.equal((await call('/api/track-export',first,{})).status,200);
    assert.equal((await call('/api/track-export',first,{})).status,200);
    const user = (await db.collection('users').doc(first).get()).data();
    assert.equal(user.freeProposalsUsed,1);
    assert.equal(user.freeProposalsUsedByDocType.invoice,1);
    assert.equal((await db.collection('users').doc(first).collection('agencyFreeDocuments').get()).size,1);
    const exported = await call('/api/user/export',first);
    assert.equal(exported.status,200);
    assert.equal(exported.data.privateDocuments.length,1);
    assert.equal(exported.data.privateDocuments[0].clientName,'Synthetic test');
});
