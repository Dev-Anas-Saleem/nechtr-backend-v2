# Nechtr backend docs

The full system design (requirements, capacity, data model, render pipeline, roadmap) lives in
the "Nechtr system design" document shared with the team. These docs cover how this repository
implements it.

- [Architecture overview](architecture/overview.md): processes, modules, request flow
- [Tenancy and row-level security](architecture/tenancy-and-rls.md)
- [Team](architecture/team.md): inviting people by email, roles, removing and leaving, plan seats
- [Job framework](architecture/jobs.md): outbox, queue, worker, sweeper
- [Media](architecture/media.md): presigned uploads and downloads in S3
- [Rendering](architecture/rendering.md): night renders through Replicate
- [Design videos](architecture/design-videos.md): motion clips from renders (Replicate) and AI
  avatar presentations (HeyGen)
- [Documents](architecture/documents.md): branded PDFs made by the worker
- [Client links, email and SMS](architecture/client-links.md): reaching homeowners without sign-in
- [Proposals and e-signature](architecture/proposals.md): good, better, best, sent and signed online
- [Site survey and voltage drop](architecture/site-survey.md): measurements, wiring, the electrical
  check and BOM cable
- [Top-down lighting plan](architecture/lighting-plan.md): zones, transformers, runs and fixtures
  drawn from above, measured into the survey, and the installer plan PDF
- [Leads and scheduling](architecture/leads-and-scheduling.md): website lead forms, the pipeline,
  converting a lead, appointments with conflict checks, client reminders and calendar feeds
- [Billing, payments and admin controls](architecture/billing-and-payments.md): plans and trials,
  monthly limits, invoices paid online through Stripe Connect, webhooks, and staff controls
- [Delivery](architecture/delivery.md): supplier orders from the signed BOM, install jobs with
  crew, checklists, photos and as-built changes, the night walkthrough, sign-off and handover pack
- [Marketplace](architecture/marketplace.md): every brand and supplier in one search, prices side
  by side, and a cart that checks out into one order per supplier
- [Client care](architecture/care.md): the installed asset register built at sign-off, warranty
  clocks and claims, service plans and agreements, maintenance visits with a service report, and
  care reminders
- [Smart controls](architecture/smart-controls.md): the client's lighting controller linked
  through its maker's cloud (provider adapters, a fake one for now), zones, remote control,
  sunset schedules pushed to the device, and offline notices
- [CompanyCam photo sync](architecture/companycam.md): a contractor's CompanyCam photos brought
  into their Nechtr projects, and how to set up the real account
- [Account deletion](architecture/account-deletion.md): deleting an account in the app or on the
  web, handing over or closing a company, and erasing a closed company
- [Permission to use outside AI services](architecture/ai-permissions.md): what is sent to whom,
  asking first, taking it back, and the checks before anything is sent
- [Reports of AI content](architecture/content-reports.md): reporting a render or video, and the
  staff queue that takes it down or keeps it
- [Voice-to-BOM](architecture/voice-bom.md): nicknames, matching, bundle rules, BOMs
- [API conventions](api-conventions.md): versioning, auth, errors, pagination, idempotency
- [Trying it end to end](testing.md): run locally, seed, smoke test, real renders, videos and push
- [Development](development.md): local setup, tests, adding a module or migration
- [Operations](operations.md): environment variables, database roles, deploy order
- [Architecture decision records](adr/)
