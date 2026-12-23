'use strict';

const sanitizeHtml = require('sanitize-html');
const { FieldValue } = require('firebase-admin/firestore');

const DOCUMENT_TYPES = Object.freeze({
    proposal: 'Angebot', briefing: 'Briefing', contract: 'Vertrag',
    roadmap: 'Roadmap', signoff: 'Abnahme', invoice: 'Rechnung'
});
const COLLECTION = 'agencyFreeDocuments';

function validType(type) {
    return typeof type === 'string' && Object.hasOwn(DOCUMENT_TYPES, type);
}

function sanitizeDocument(html) {
    if (typeof html !== 'string' || html.length > 200000) throw new Error('INVALID_DOCUMENT_HTML');
    return sanitizeHtml(html, {
        allowedTags: ['p', 'h2', 'h3', 'blockquote', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'strong', 'em', 'b', 'i', 'br', 'span', 'div'],
        allowedAttributes: { '*': ['class'], th: ['style'], td: ['style'] },
        allowedClasses: { '*': ['mt-2', 'mt-4', 'mt-6', 'space-y-1', 'font-semibold', 'text-slate-400', 'italic'] },
        allowedStyles: { '*': { width: [/^(?:100|[1-9]?[0-9])%$/] } },
        allowedSchemes: []
    });
}

function documentSnapshot(input, html) {
    const limits = { clientName: 240, projectGoals: 16000, deliverables: 16000,
        category: 240, budget: 120, deadline: 120, agencyName: 240, agencyEmail: 320,
        language: 8, tone: 30, documentType: 20 };
    const data = {};
    for (const [field, limit] of Object.entries(limits)) {
        const value = input[field] ?? '';
        if (typeof value !== 'string' || value.length > limit) throw new Error('INVALID_DOCUMENT_INPUT');
        data[field] = value;
    }
    if (!validType(data.documentType)) throw new Error('INVALID_DOCUMENT_TYPE');
    data.html = sanitizeDocument(html);
    if (!data.html.trim() || !sanitizeHtml(data.html, { allowedTags: [], allowedAttributes: {} }).trim()) {
        throw new Error('EMPTY_DOCUMENT');
    }
    return data;
}

function usedType(profile, type) {
    return (profile.freeProposalsUsedByDocType?.[type] || 0) >= 1;
}

// Exactly one document per type, atomically with the quota. An aborted storage
// write cannot burn the allowance; parallel generations cannot overwrite it.
async function commitGeneration(db, userRef, document, hasPro) {
    const ref = userRef.collection(COLLECTION).doc(document.documentType);
    return db.runTransaction(async tx => {
        const profile = await tx.get(userRef);
        if (!profile.exists) return 'unavailable';
        if (hasPro(profile.data())) return 'pro';
        const existing = await tx.get(ref);
        if (usedType(profile.data(), document.documentType) || existing.exists) return 'limit';
        tx.create(ref, { ...document, createdAt: FieldValue.serverTimestamp() });
        tx.update(userRef, {
            freeProposalsUsed: FieldValue.increment(1),
            [`freeProposalsUsedByDocType.${document.documentType}`]: FieldValue.increment(1)
        });
        return 'saved';
    });
}

async function readPrivateDocument(userRef, type) {
    if (!validType(type)) throw new Error('INVALID_DOCUMENT_TYPE');
    const snap = await userRef.collection(COLLECTION).doc(type).get();
    if (!snap.exists) return null;
    return documentSnapshot({ ...snap.data(), documentType: type }, snap.data().html);
}

module.exports = { COLLECTION, DOCUMENT_TYPES, validType, sanitizeDocument, documentSnapshot, usedType, commitGeneration, readPrivateDocument };
