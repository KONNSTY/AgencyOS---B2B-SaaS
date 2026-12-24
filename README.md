# AgencyOS — B2B Agency Operations

**Full-stack SaaS portfolio project · Paul Konstantin Regler**

AgencyOS (previously ProposalGenius) supports agencies and freelancers through digital proposal creation, client acceptance, follow-up and subscription workflows. This repository contains a public project snapshot.

## What to explore

| Capability | Engineering focus |
| --- | --- |
| Proposal lifecycle | Create, save, publish, duplicate and manage client proposals |
| Client workflows | Proposal access, acceptance and signatures; engagement tracking and analytics |
| AI integration | Proposal generation, deal scoring and support-chat provider integrations |
| Account & access | Firebase authentication, server-side authorization and subscription-gated endpoints |
| Billing & communications | Stripe Checkout, webhook and customer portal handlers, Brevo integration and follow-up scheduling |

## Technology

- **Backend:** Node.js, Express, JavaScript
- **Frontend:** HTML, CSS and JavaScript
- **Identity & data:** Firebase Authentication, Firestore, Firebase Admin SDK
- **Integrations:** Stripe, Google Generative AI, Brevo
- **Operations:** Docker, rate limiting, Helmet and environment-based configuration

## Source guide

| File | Review focus |
| --- | --- |
| [Server](ProposalGenius/server.js) | HTTP routes, middleware, integration and proposal workflows |
| [Package manifest](ProposalGenius/package.json) | Dependencies and application entry points |
| [Firestore rules](ProposalGenius/firestore.rules) | Data-access rules |
| [Storage rules](ProposalGenius/storage.rules) | File-access rules |
| [Email service](ProposalGenius/emailService.js) | Notification integration |
| [Scheduler](ProposalGenius/cronService.js) | Background and follow-up workflows |
| [Dockerfile](ProposalGenius/Dockerfile) | Container build configuration |

## Local development

The application is located in `ProposalGenius/`. Use your own development accounts and environment variables; never commit private keys or credentials.

```bash
cd ProposalGenius
npm ci
cp .env.example .env
npm run dev
```

Configure the required providers using the environment template. External billing, email and AI operations require suitable development credentials. Use test-mode services and synthetic data when reviewing the application; do not exercise real payments or send real customer communications.

This is a portfolio snapshot, not a statement that every integration, security control or production workflow has been independently verified. Refer to the source and its current development status for implementation details.

## Author

Paul Konstantin Regler — AI Software Engineer & Full-Stack / Backend Engineer

[Portfolio](https://reglerproductions.com) · [LinkedIn](https://linkedin.com/in/paulkonstantinregler)
