'use strict';

// AgencyOS shares the Stripe account with other products. Every entitlement
// change must be tied to an AgencyOS price and the already linked subscription.
function isAgencySubscription(subscription, priceIds) {
    return Boolean(subscription?.id && subscription?.customer
        && subscription.items?.data?.some(item => priceIds.has(item?.price?.id)));
}

function linkedSubscription(profile, subscription) {
    return Boolean(profile?.stripeCustomerId && profile.stripeSubscriptionId
        && profile.stripeCustomerId === subscription?.customer
        && profile.stripeSubscriptionId === subscription?.id);
}

function invoiceSubscriptionId(invoice) {
    const value = invoice?.subscription || invoice?.parent?.subscription_details?.subscription;
    return typeof value === 'string' ? value : value?.id || null;
}

module.exports = { isAgencySubscription, linkedSubscription, invoiceSubscriptionId };
