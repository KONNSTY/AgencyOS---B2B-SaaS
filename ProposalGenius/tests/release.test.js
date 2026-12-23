'use strict';
const { test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const { once, EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { generateKeyPairSync } = require('node:crypto');

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
process.env.NODE_ENV = 'test';
process.env.GCLOUD_PROJECT = 'demo-agency-release-qa';
process.env.FIREBASE_SERVICE_ACCOUNT = JSON.stringify({
    project_id: 'demo-agency-release-qa',
    client_email: 'test@demo-agency-release-qa.iam.gserviceaccount.com',
    private_key: privateKey.export({ format: 'pem', type: 'pkcs8' })
});
for (const key of ['GEMINI_API_KEY', 'BREVO_API_KEY']) delete process.env[key];
process.env.STRIPE_SECRET_KEY = 'sk_test_synthetic_qa_not_a_real_key';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_synthetic_qa_not_a_real_secret';
process.env.AGENCY_OS_PRICE_EUR_MONTHLY = 'price_agency_qa';
const app = require('../server');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, FieldValue, Timestamp } = require('firebase-admin/firestore');
const { getStorage } = require('firebase-admin/storage');
const { DOCUMENT_TYPES, sanitizeDocument } = require('../privateDocuments');
const { isPublicAddress, resolveWebhook, sendWebhook } = require('../outboundWebhook');

const records = new Map();
const clone = data => structuredClone(data);
const db = getFirestore();
function ref(path) {
    return {
        path, id: path.split('/').at(-1),
        collection: name => collection(path + '/' + name),
        async get() { return { exists: records.has(path), data: () => clone(records.get(path)), ref: this }; },
        async update(fields) { applyUpdate(path, fields); },
        async set(data, options) { records.set(path, options?.merge ? {...records.get(path), ...clone(data)} : clone(data)); },
        async delete() { records.delete(path); }
    };
}
function collection(path) {
    return {
        doc: id => ref(path + '/' + id),
        where(field, op, value) {
            assert.equal(op, '==');
            return { async get() {
                const docs = [];
                for (const [key, data] of records) {
                    if (key.startsWith(path + '/') && key.split('/').length === path.split('/').length + 1 && data[field] === value) {
                        docs.push({id:key.split('/').at(-1), ref:ref(key), data:()=>clone(data)});
                    }
                }
                return { docs, empty: docs.length === 0 };
            }};
        }
    };
}
function applyUpdate(path, fields) {
    const record = clone(records.get(path));
    assert.ok(record, 'test attempted to update missing record');
    for (const [key, value] of Object.entries(fields)) {
        const parts = key.split('.');
        let target = record;
        for (const part of parts.slice(0, -1)) target = target[part] ||= {};
        const last = parts.at(-1);
        target[last] = typeof value?.operand === 'number' ? (target[last] || 0) + value.operand : 'timestamp';
    }
    records.set(path, record);
}
let chain = Promise.resolve();
let rejectNextCommit = false;
function transaction(callback) {
    const operation = chain.then(async () => {
        const writes = [];
        const tx = {
            get: r => r.get(),
            create: (r, data) => writes.push(() => {
                assert.equal(records.has(r.path), false);
                records.set(r.path, clone(data));
            }),
            update: (r, data) => writes.push(() => applyUpdate(r.path, data))
        };
        const result = await callback(tx);
        if (rejectNextCommit) { rejectNextCommit = false; throw new Error('synthetic storage outage'); }
        for (const write of writes) write();
        return result;
    });
    chain = operation.catch(() => {});
    return operation;
}
let server, origin;
before(async () => {
    mock.method(db, 'collection', name => collection(name));
    mock.method(db, 'runTransaction', transaction);
    mock.method(getAuth(), 'verifyIdToken', async token => {
        if (!['alice', 'bob', 'pro', 'legacy', 'outage', 'new'].includes(token)) throw new Error('invalid');
        return { uid: token, email: token + '@example.test' };
    });
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = 'http://127.0.0.1:' + server.address().port;
});
after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    mock.restoreAll();
});
function seed(uid, extra = {}) {
    records.set('users/' + uid, { uid, isPro: false, freeProposalsUsed: 0, freeProposalsUsedByDocType: {}, ...extra });
}
async function http(path, user, body) {
    const headers = user ? { Authorization: 'Bearer ' + user } : {};
    if (body) headers['Content-Type'] = 'application/json';
    const response = await fetch(origin + path, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json(), headers: response.headers };
}
const requestDocument = (type, client = 'Synthetic Business') => ({ documentType: type, clientName: client, projectGoals: 'A documented workflow', deliverables: 'Planning: review', category: 'QA', budget: '100 EUR', deadline: '1 week', language: 'en', tone: 'professional' });

test('modular Firebase SDK creates Auth, Firestore and Storage and supports timestamp/increments', () => {
    assert.ok(getAuth()); assert.ok(getFirestore()); assert.ok(getStorage());
    assert.equal(Timestamp.fromDate(new Date(0)).toMillis(), 0);
    assert.ok(FieldValue.increment(1));
});

test('all six Free types persist atomically, reopen without quota use, and isolate account data', async () => {
    seed('alice'); seed('bob');
    for (const type of Object.keys(DOCUMENT_TYPES)) {
        const created = await http('/api/generate', 'alice', requestDocument(type));
        assert.equal(created.status, 200, JSON.stringify(created.data));
        assert.equal(created.data.saved, true);
        assert.equal((await http('/api/generate', 'alice', requestDocument(type))).status, 403);
        const opened = await http('/api/private-documents/' + type, 'alice');
        assert.equal(opened.status, 200);
        assert.equal(opened.headers.get('cache-control'), 'no-store');
        assert.equal(opened.data.document.html, created.data.html);
        assert.equal(opened.data.document.clientName, 'Synthetic Business');
        assert.equal((await http('/api/private-documents/' + type, 'bob')).status, 404);
    }
    assert.equal(records.get('users/alice').freeProposalsUsed, 6);
    assert.equal((await http('/api/track-export', 'alice', {})).status, 200);
    assert.equal((await http('/api/track-export', 'alice', {})).status, 200);
    assert.equal(records.get('users/alice').freeProposalsUsed, 6);
    assert.equal((await http('/api/private-documents/proposal', null)).status, 401);
    assert.equal((await http('/api/private-documents/proposal', 'invalid')).status, 401);
    assert.equal((await http('/api/private-documents/invalid', 'alice')).status, 400);
    assert.equal((await http('/api/proposals/publish', 'alice', requestDocument('proposal'))).status, 403);
});
test('parallel first requests produce one document and failed write consumes no quota', async () => {
    seed('bob');
    const result = await Promise.all([
        http('/api/generate', 'bob', requestDocument('proposal', 'A')),
        http('/api/generate', 'bob', requestDocument('proposal', 'B'))
    ]);
    assert.deepEqual(result.map(r=>r.status).sort(), [200,403]);
    const saved = await http('/api/private-documents/proposal','bob');
    assert.ok(['A','B'].includes(saved.data.document.clientName));
    assert.equal(records.get('users/bob').freeProposalsUsed, 1);
    seed('outage');
    rejectNextCommit = true;
    assert.equal((await http('/api/generate','outage',requestDocument('invoice'))).status,503);
    assert.equal(records.get('users/outage').freeProposalsUsed,0);
    assert.equal((await http('/api/private-documents/invoice','outage')).status,404);
    assert.equal((await http('/api/generate','outage',requestDocument('invoice'))).status,200);
});
test('old quota remains intact; Pro generation remains unlimited', async () => {
    seed('legacy', { freeProposalsUsed: 1, freeProposalsUsedByDocType: { invoice: 1 }});
    assert.equal((await http('/api/private-documents/invoice','legacy')).status,404);
    assert.equal((await http('/api/generate','legacy',requestDocument('invoice'))).status,403);
    seed('pro', { isPro: true, subscriptionStatus: 'active', subscriptionAccessUntil: new Date(Date.now()+86400000).toISOString() });
    for (let i = 0; i < 2; i++) {
        const res = await http('/api/generate','pro',requestDocument('proposal'));
        assert.equal(res.status,200);
        assert.equal(res.data.saved,false);
    }
    assert.equal(records.get('users/pro').freeProposalsUsed,0);
});
test('profile initialization cannot overwrite an existing quota', async () => {
    const created = await http('/api/user/profile','new');
    assert.equal(created.status,200);
    assert.equal((await http('/api/generate','new',requestDocument('proposal'))).status,200);
    const profile = await http('/api/user/profile','new');
    assert.equal(profile.data.profile.freeProposalsUsed,1);
});
test('document sanitizer preserves document markup and strips unsupported attributes/elements', () => {
    assert.equal(sanitizeDocument('<h2>Scope</h2><table><tbody><tr><td style="width:35%">One</td></tr></tbody></table>'), '<h2>Scope</h2><table><tbody><tr><td style="width:35%">One</td></tr></tbody></table>');
    assert.equal(sanitizeDocument('<p id="non-document" style="color:red">Hello <strong>world</strong></p><img src="https://example.test/image.png">'),'<p>Hello <strong>world</strong></p>');
    assert.throws(() => sanitizeDocument('a'.repeat(200001)));
});
test('webhook resolution rejects non-public destinations and pins one approved DNS record', async () => {
    assert.equal(isPublicAddress('127.0.0.1'),false);
    assert.equal(isPublicAddress('::ffff:10.0.0.1'),false);
    assert.equal(isPublicAddress('fe80::1'),false);
    assert.equal(isPublicAddress('8.8.8.8'),true);
    const internal = async () => [{ address: '127.0.0.1', family: 4 }];
    await assert.rejects(resolveWebhook('https://example.test', internal));
    await assert.rejects(resolveWebhook('http://example.test',internal));
    let count = 0;
    const result = await sendWebhook('https://example.test/hook', { headers: {}, body: '{}' }, {
        lookup: async () => { count++; return [{ address: '8.8.8.8', family: 4 }]; },
        request(options, cb) {
            assert.equal(options.hostname, 'example.test');
            assert.equal(options.agent, false);
            options.lookup('example.test', {all:true}, (err, records) => {
                assert.ifError(err); assert.deepEqual(records, [{address:'8.8.8.8',family:4}]);
            });
            const req = new EventEmitter();
            req.end = () => {
                const response = new PassThrough();
                response.statusCode=302; response.statusMessage='Found';
                cb(response); response.end('redirect not followed');
            };
            req.destroy = () => {};
            return req;
        }
    });
    assert.equal(count,1); assert.equal(result.ok,false); assert.equal(result.status,302);
});
test('unauthenticated health and private endpoints behave normally; no Stripe transaction', async () => {
    assert.equal((await http('/api/health')).status,200);
    assert.equal((await http('/api/generate',null,requestDocument('proposal'))).status,401);
    const response = await fetch(origin + '/api/webhook', { method:'POST',headers:{'Content-Type':'application/json'},body:'{}' });
    assert.notEqual(response.status,200);
});

test('billing accepts only configured product prices and the linked subscription', () => {
    const { isAgencySubscription, linkedSubscription, invoiceSubscriptionId } = require('../billingScope');
    const prices = new Set(['price_agency_qa']);
    const subscription = { id: 'sub_agency_qa', customer: 'cus_qa', items: { data: [{price:{id:'price_agency_qa'}}] } };
    const profile = { stripeCustomerId: 'cus_qa', stripeSubscriptionId: 'sub_agency_qa' };
    assert.equal(isAgencySubscription(subscription,prices),true);
    assert.equal(isAgencySubscription({...subscription,items:{data:[{price:{id:'price_unrelated_qa'}}]}},prices),false);
    assert.equal(linkedSubscription(profile,subscription),true);
    assert.equal(linkedSubscription({...profile,stripeSubscriptionId:'sub_other_qa'},subscription),false);
    assert.equal(linkedSubscription({...profile,stripeCustomerId:'cus_other_qa'},subscription),false);
    assert.equal(invoiceSubscriptionId({parent:{subscription_details:{subscription:'sub_agency_qa'}}}),'sub_agency_qa');
    assert.equal(invoiceSubscriptionId({subscription:'sub_agency_qa'}),'sub_agency_qa');
    assert.equal(invoiceSubscriptionId({customer:'cus_qa'}),null);
});

test('signed synthetic Stripe events cannot change unrelated subscriptions; linked product state updates', async () => {
    const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
    seed('pro', { stripeCustomerId: 'cus_qa', stripeSubscriptionId: 'sub_agency_qa' });
    const period = Math.floor(Date.now()/1000)+3600;
    const base = { id:'sub_agency_qa', customer:'cus_qa', status:'active', current_period_end:period,
        items:{data:[{price:{id:'price_agency_qa'}}]} };
    async function event(id, subscription, signed = true) {
        const payload=JSON.stringify({id, type:'customer.subscription.updated',data:{object:subscription}});
        const signature=stripe.webhooks.generateTestHeaderString({payload,secret:signed?process.env.STRIPE_WEBHOOK_SECRET:'wrong'});
        return fetch(origin+'/api/webhook',{method:'POST',headers:{'Content-Type':'application/json','Stripe-Signature':signature},body:payload});
    }
    assert.equal((await event('evt_invalid',base,false)).status,400);
    assert.equal(records.get('users/pro').isPro,false);
    assert.equal((await event('evt_other_price',{...base,items:{data:[{price:{id:'price_other_qa'}}]}})).status,200);
    assert.equal(records.get('users/pro').isPro,false);
    assert.equal((await event('evt_other_subscription',{...base,id:'sub_other_qa'})).status,200);
    assert.equal(records.get('users/pro').isPro,false);
    assert.equal((await event('evt_agency',base)).status,200);
    assert.equal(records.get('users/pro').isPro,true);
    const duplicate=await event('evt_agency',base);
    assert.equal((await duplicate.json()).duplicate,true);
    const linked=records.get('users/pro/productAccess/agency_os');
    assert.equal(linked.active,true);
    assert.equal(linked.stripeSubscriptionId,'sub_agency_qa');
});
