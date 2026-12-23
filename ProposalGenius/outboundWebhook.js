'use strict';
const dns = require('node:dns').promises;
const https = require('node:https');
const ipaddr = require('ipaddr.js');

function isPublicAddress(value) {
    try {
        const address = ipaddr.process(String(value).replace(/^\[|\]$/g, ''));
        if (address.range() !== 'unicast') return false;
        return address.kind() === 'ipv4' || address.match(ipaddr.parse('2000::'), 3);
    } catch {
        return false;
    }
}

async function resolveWebhook(rawUrl, lookup = dns.lookup) {
    const url = new URL(String(rawUrl || '').trim());
    if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) {
        throw new Error('WEBHOOK_URL_REJECTED');
    }
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    const records = await lookup(hostname, { all: true, verbatim: true });
    if (!records.length || records.some(r => !isPublicAddress(r.address))) throw new Error('WEBHOOK_URL_REJECTED');
    return { url, hostname, record: records[0] };
}

async function validateOutboundUrl(rawUrl) {
    return (await resolveWebhook(rawUrl)).url.toString();
}

// Resolve exactly once for each send and pin the connection to the validated
// address, preserving TLS host verification. No redirects, bounded response.
async function sendWebhook(rawUrl, { headers, body, signal }, { lookup = dns.lookup, request = https.request } = {}) {
    let timer;
    const deadline = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('WEBHOOK_TIMEOUT')), 8000);
    });
    let req;
    let abort;
    try {
        const { url, hostname, record } = await Promise.race([resolveWebhook(rawUrl, lookup), deadline]);
        if (signal?.aborted) throw new Error('WEBHOOK_ABORTED');
        return await Promise.race([deadline, new Promise((resolve, reject) => {
            req = request({
                protocol: 'https:', hostname, port: 443, path: url.pathname + url.search,
                method: 'POST', headers, agent: false, autoSelectFamily: false,
                lookup(name, options, callback) {
                    if (name !== hostname) return callback(new Error('WEBHOOK_URL_REJECTED'));
                    if (options?.all) return callback(null, [record]);
                    callback(null, record.address, record.family);
                }
            }, response => {
                let buffer = Buffer.alloc(0);
                response.on('data', chunk => {
                    buffer = Buffer.concat([buffer, chunk.subarray(0, Math.max(0, 1024 - buffer.length))]);
                    if (buffer.length >= 1024) {
                        response.destroy();
                        finish();
                    }
                });
                function finish() {
                    resolve({ ok: response.statusCode >= 200 && response.statusCode < 300,
                        status: response.statusCode, statusText: response.statusMessage || '',
                        text: async () => buffer.toString('utf8') });
                }
                response.on('end', finish);
                response.on('error', reject);
            });
            req.on('error', reject);
            abort = () => req.destroy(new Error('WEBHOOK_ABORTED'));
            signal?.addEventListener('abort', abort, { once: true });
            req.end(body);
        })]);
    } finally {
        clearTimeout(timer);
        if (abort) signal?.removeEventListener('abort', abort);
        req?.destroy();
    }
}

module.exports = { isPublicAddress, resolveWebhook, validateOutboundUrl, sendWebhook };
