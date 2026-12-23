import { eq, sql } from 'drizzle-orm';

import { newId } from '../src/common/ids.js';
import {
  accessories,
  aiPermissions,
  appointmentAssignees,
  appointments,
  asBuiltChanges,
  auditEvents,
  bomLines,
  boms,
  bundleRules,
  calendarFeeds,
  careReminders,
  checklistTemplates,
  clientLinks,
  companies,
  companycamConnections,
  companycamPhotos,
  companycamProjectLinks,
  companyInvites,
  companyNicknames,
  companySettings,
  companySubscriptions,
  companySuppliers,
  contentReports,
  controllerCommands,
  controllerSchedules,
  controllerZones,
  customers,
  designVideos,
  documents,
  fixtureAiming,
  fixtureBrands,
  fixturePlacements,
  fixtures,
  handovers,
  handoverSignoffs,
  installChecklistItems,
  installCrew,
  installedAssets,
  installJobs,
  installMaterials,
  installPhotos,
  invoices,
  jobs,
  leads,
  leadSources,
  lightingControllers,
  lightingPlans,
  marketplaceCartLines,
  marketplaceCarts,
  mediaAssets,
  messages,
  notifications,
  paymentAccounts,
  payments,
  planFixtures,
  planRunFixtures,
  plans,
  planWireRuns,
  planZones,
  projects,
  properties,
  proposalOptions,
  proposals,
  proposalSignatures,
  punchItems,
  purchaseOrderLines,
  purchaseOrders,
  renders,
  scenes,
  serviceAgreements,
  servicePlans,
  serviceVisitItems,
  serviceVisits,
  sitePowerSources,
  siteSurveyAreas,
  siteSurveys,
  siteTransformers,
  siteWireRunFixtures,
  siteWireRuns,
  stripeEvents,
  supplierItems,
  suppliers,
  usageCounters,
  videoPresenters,
  voiceCaptures,
  warrantyClaims,
} from '../src/database/schema/index.js';
import { createCompany, createTestApp, newUser, userId, type TestApp } from './helpers.js';

/** Drizzle wraps driver errors; the PostgreSQL message is on `cause`. */
async function expectDbError(promise: Promise<unknown>, pattern: RegExp): Promise<void> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );

  expect(error, 'expected the query to fail').toBeInstanceOf(Error);
  const cause = (error as Error & { cause?: Error }).cause;

  expect(cause?.message ?? (error as Error).message).toMatch(pattern);
}

/** Proves isolation in the database itself, below the API: a query with no WHERE still can't leak. */
describe('tenant isolation (row-level security)', () => {
  let t: TestApp;
  let companyA: string;
  let companyB: string;
  let userA: string;

  beforeAll(async () => {
    t = await createTestApp();
    const a = newUser();
    const b = newUser();

    companyA = await createCompany(t, a, 'A Lighting');
    companyB = await createCompany(t, b, 'B Lighting');
    userA = await userId(t, a);
  });
  afterAll(() => t.close());

  it('returns only the current company from an unfiltered select', async () => {
    const rows = await t.db.tenant((tx) => tx.select({ id: companies.id }).from(companies), {
      companyId: companyA,
      userId: null,
    });

    expect(rows.map((r) => r.id)).toEqual([companyA]);
  });

  it('returns nothing without a company context', async () => {
    const rows = await t.db.tenant((tx) => tx.select().from(companies), {
      companyId: null,
      userId: null,
    });

    expect(rows).toEqual([]);
  });

  it('lets a user see the companies they belong to, and no others', async () => {
    const rows = await t.db.tenant((tx) => tx.select({ id: companies.id }).from(companies), {
      companyId: null,
      userId: userA,
    });

    expect(rows.map((r) => r.id)).toEqual([companyA]);
  });

  it("refuses to write into another company's rows", async () => {
    await expect(
      t.db.tenant(
        (tx) =>
          tx
            .update(companies)
            .set({ name: 'pwned' })
            .where(sql`${companies.id} = ${companyB}`)
            .returning(),
        { companyId: companyA, userId: null },
      ),
    ).resolves.toEqual([]);

    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx.insert(auditEvents).values({
            id: crypto.randomUUID(),
            companyId: companyB,
            actorType: 'system',
            action: 'forged',
            targetType: 'company',
          }),
        { companyId: companyA, userId: null },
      ),
      /row-level security/,
    );
  });

  it("hides another company's projects and scenes, and refuses cross-company scenes", async () => {
    const projectB = newId();

    await t.db.tenant(
      async (tx) => {
        await tx.insert(projects).values({ id: projectB, companyId: companyB, name: 'B job' });
        await tx
          .insert(scenes)
          .values({ id: newId(), companyId: companyB, projectId: projectB, name: 'Front' });
      },
      { companyId: companyB, userId: null },
    );

    const visible = await t.db.tenant(
      async (tx) => ({
        projects: await tx.select().from(projects),
        scenes: await tx.select().from(scenes),
      }),
      { companyId: companyA, userId: null },
    );

    expect(visible.projects.every((p) => p.companyId === companyA)).toBe(true);
    expect(visible.scenes.every((s) => s.companyId === companyA)).toBe(true);

    // Company A cannot attach a scene to company B's project, even knowing its id.
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx
            .insert(scenes)
            .values({ id: newId(), companyId: companyA, projectId: projectB, name: 'x' }),
        { companyId: companyA, userId: null },
      ),
      /scenes_project_fk/,
    );
  });

  it("hides another company's media and refuses it as a scene photo", async () => {
    const projectB = newId();
    const mediaB = newId();

    await t.db.tenant(
      async (tx) => {
        await tx.insert(projects).values({ id: projectB, companyId: companyB, name: 'B job' });
        await tx.insert(mediaAssets).values({
          id: mediaB,
          companyId: companyB,
          projectId: projectB,
          kind: 'site_photo',
          status: 'ready',
          storageKey: `companies/${companyB}/projects/${projectB}/media/${mediaB}.jpg`,
          contentType: 'image/jpeg',
        });
      },
      { companyId: companyB, userId: null },
    );

    const visible = await t.db.tenant((tx) => tx.select().from(mediaAssets), {
      companyId: companyA,
      userId: null,
    });

    expect(visible.every((m) => m.companyId === companyA)).toBe(true);

    const projectA = newId();

    await expectDbError(
      t.db.tenant(
        async (tx) => {
          await tx.insert(projects).values({ id: projectA, companyId: companyA, name: 'A job' });
          await tx.insert(scenes).values({
            id: newId(),
            companyId: companyA,
            projectId: projectA,
            name: 'Front',
            photoMediaId: mediaB,
          });
        },
        { companyId: companyA, userId: null },
      ),
      /scenes_photo_fk/,
    );
  });

  it("refuses a placement on another company's scene", async () => {
    const projectB = newId();
    const sceneB = newId();
    const brandId = newId();
    const fixtureId = newId();

    await t.db.system(async (tx) => {
      await tx.insert(fixtureBrands).values({ id: brandId, name: `Brand ${brandId}` });
      await tx
        .insert(fixtures)
        .values({ id: fixtureId, brandId, model: 'X', name: 'X', fixtureType: 'spot' });
      await tx.insert(projects).values({ id: projectB, companyId: companyB, name: 'B job' });
      await tx
        .insert(scenes)
        .values({ id: sceneB, companyId: companyB, projectId: projectB, name: 'Front' });
    });

    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx.insert(fixturePlacements).values({
            id: newId(),
            companyId: companyA,
            projectId: projectB,
            sceneId: sceneB,
            fixtureId,
            x: 0.5,
            y: 0.5,
          }),
        { companyId: companyA, userId: null },
      ),
      /fixture_placements_scene_fk/,
    );
  });

  it("hides another company's nicknames and refuses writing one for it", async () => {
    const brandId = newId();
    const fixtureId = newId();

    await t.db.system(async (tx) => {
      await tx.insert(fixtureBrands).values({ id: brandId, name: `Brand ${brandId}` });
      await tx
        .insert(fixtures)
        .values({ id: fixtureId, brandId, model: 'N', name: 'N', fixtureType: 'path' });
      await tx
        .insert(companyNicknames)
        .values({ id: newId(), companyId: companyB, phrase: `secret ${brandId}`, fixtureId });
    });

    const seenByA = await t.db.tenant((tx) => tx.select().from(companyNicknames), {
      companyId: companyA,
      userId: null,
    });

    expect(seenByA.every((row) => row.companyId === companyA)).toBe(true);
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx
            .insert(companyNicknames)
            .values({ id: newId(), companyId: companyB, phrase: 'forged', fixtureId }),
        { companyId: companyA, userId: null },
      ),
      /row-level security/,
    );
  });

  it("shares default bundle rules, hides another company's, and keeps defaults staff-only", async () => {
    const brandId = newId();
    const accessoryId = newId();
    const defaultRule = newId();
    const ruleOfB = newId();

    await t.db.system(async (tx) => {
      await tx.insert(fixtureBrands).values({ id: brandId, name: `Brand ${brandId}` });
      await tx
        .insert(accessories)
        .values({ id: accessoryId, brandId, model: 'C', name: 'C', kind: 'connector' });
      await tx.insert(bundleRules).values([
        // Inactive, so this default never shows up in other suites' BOMs.
        { id: defaultRule, name: 'default', accessoryId, mode: 'per_fixture', active: false },
        { id: ruleOfB, companyId: companyB, name: 'B', accessoryId, mode: 'per_fixture' },
      ]);
    });

    const seenByA = await t.db.tenant((tx) => tx.select().from(bundleRules), {
      companyId: companyA,
      userId: null,
    });
    const seenIds = seenByA.map((row) => row.id);

    expect(seenIds).toContain(defaultRule);
    expect(seenIds).not.toContain(ruleOfB);
    expect(seenByA.every((row) => row.companyId === null || row.companyId === companyA)).toBe(true);
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx
            .insert(bundleRules)
            .values({ id: newId(), name: 'forged', accessoryId, mode: 'per_fixture' }),
        { companyId: companyA, userId: null },
      ),
      /row-level security/,
    );

    const updated = await t.db.tenant(
      (tx) =>
        tx
          .update(bundleRules)
          .set({ quantity: 99 })
          .where(sql`${bundleRules.id} = ${defaultRule}`)
          .returning(),
      { companyId: companyA, userId: null },
    );

    expect(updated).toEqual([]);
  });

  it("refuses a BOM line on another company's BOM", async () => {
    const projectB = newId();
    const bomB = newId();

    await t.db.system(async (tx) => {
      await tx.insert(projects).values({ id: projectB, companyId: companyB, name: 'B job' });
      await tx
        .insert(boms)
        .values({ id: bomB, companyId: companyB, projectId: projectB, name: 'B' });
    });

    const seenByA = await t.db.tenant((tx) => tx.select().from(boms), {
      companyId: companyA,
      userId: null,
    });

    expect(seenByA.map((row) => row.id)).not.toContain(bomB);
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx.insert(bomLines).values({
            id: newId(),
            companyId: companyA,
            bomId: bomB,
            itemType: 'custom',
            description: 'forged',
            quantity: 1,
            source: 'manual',
          }),
        { companyId: companyA, userId: null },
      ),
      /bom_lines_bom_fk/,
    );
  });

  it("refuses a voice capture on another company's BOM and hides its captures", async () => {
    const projectB = newId();
    const bomB = newId();
    const captureB = newId();

    await t.db.system(async (tx) => {
      await tx.insert(projects).values({ id: projectB, companyId: companyB, name: 'B job' });
      await tx
        .insert(boms)
        .values({ id: bomB, companyId: companyB, projectId: projectB, name: 'B' });
      await tx.insert(voiceCaptures).values({
        id: captureB,
        companyId: companyB,
        projectId: projectB,
        bomId: bomB,
        transcript: 'secret',
      });
    });

    const seenByA = await t.db.tenant((tx) => tx.select().from(voiceCaptures), {
      companyId: companyA,
      userId: null,
    });

    expect(seenByA.map((row) => row.id)).not.toContain(captureB);
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx.insert(voiceCaptures).values({
            id: newId(),
            companyId: companyA,
            projectId: projectB,
            bomId: bomB,
            transcript: 'forged',
          }),
        { companyId: companyA, userId: null },
      ),
      /voice_captures_bom_fk/,
    );
  });

  it("hides another company's supplier accounts", async () => {
    const supplierId = newId();

    await t.db.system(async (tx) => {
      await tx.insert(suppliers).values({ id: supplierId, name: `Supplier ${supplierId}` });
      await tx.insert(companySuppliers).values({
        id: newId(),
        companyId: companyB,
        supplierId,
        accountNumber: 'B-SECRET',
      });
    });

    const seenByA = await t.db.tenant((tx) => tx.select().from(companySuppliers), {
      companyId: companyA,
      userId: null,
    });

    expect(seenByA.every((row) => row.companyId === companyA)).toBe(true);
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx.insert(companySuppliers).values({ id: newId(), companyId: companyB, supplierId }),
        { companyId: companyA, userId: null },
      ),
      /row-level security/,
    );
  });

  it("keeps each user's notifications to themself", async () => {
    await t.db.system((tx) =>
      tx.insert(notifications).values({
        id: newId(),
        companyId: companyA,
        userId: userA,
        type: 'test',
        title: 'For A only',
        body: 'x',
      }),
    );

    const asOther = await t.db.tenant((tx) => tx.select().from(notifications), {
      companyId: companyA,
      userId: newId(),
    });
    const asOwner = await t.db.tenant((tx) => tx.select().from(notifications), {
      companyId: companyA,
      userId: userA,
    });
    const otherCompany = await t.db.tenant((tx) => tx.select().from(notifications), {
      companyId: companyB,
      userId: null,
    });

    expect(asOther).toEqual([]);
    expect(asOwner.map((n) => n.title)).toContain('For A only');
    expect(otherCompany.every((n) => n.companyId === companyB)).toBe(true);
  });

  it("hides another company's customers and properties, and refuses cross-company links", async () => {
    const customerB = newId();
    const propertyB = newId();

    await t.db.tenant(
      async (tx) => {
        await tx.insert(customers).values({ id: customerB, companyId: companyB, name: 'B client' });
        await tx
          .insert(properties)
          .values({ id: propertyB, companyId: companyB, customerId: customerB });
      },
      { companyId: companyB, userId: null },
    );

    const visible = await t.db.tenant(
      async (tx) => ({
        customers: await tx.select().from(customers),
        properties: await tx.select().from(properties),
      }),
      { companyId: companyA, userId: null },
    );

    expect(visible.customers.every((c) => c.companyId === companyA)).toBe(true);
    expect(visible.properties.every((p) => p.companyId === companyA)).toBe(true);

    // Company A can't add a property to B's customer, or point a project at B's property.
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx.insert(properties).values({ id: newId(), companyId: companyA, customerId: customerB }),
        { companyId: companyA, userId: null },
      ),
      /properties_customer_fk/,
    );
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx
            .insert(projects)
            .values({ id: newId(), companyId: companyA, name: 'x', propertyId: propertyB }),
        { companyId: companyA, userId: null },
      ),
      /projects_property_fk/,
    );
  });

  it("hides another company's settings and refuses to write them", async () => {
    await t.db.tenant(
      (tx) => tx.insert(companySettings).values({ companyId: companyB, laborRateCents: 9000 }),
      { companyId: companyB, userId: null },
    );

    const visible = await t.db.tenant((tx) => tx.select().from(companySettings), {
      companyId: companyA,
      userId: null,
    });

    expect(visible.every((row) => row.companyId === companyA)).toBe(true);
    await expectDbError(
      t.db.tenant(
        (tx) => tx.insert(companySettings).values({ companyId: companyB, laborRateCents: 1 }),
        { companyId: companyA, userId: null },
      ),
      /row-level security/,
    );
  });

  it("hides another company's documents and refuses one on another company's project", async () => {
    const projectB = newId();

    await t.db.tenant(
      async (tx) => {
        await tx.insert(projects).values({ id: projectB, companyId: companyB, name: 'B job' });
        await tx.insert(documents).values({
          id: newId(),
          companyId: companyB,
          projectId: projectB,
          kind: 'project_summary',
          title: 'B doc',
          storageKey: `companies/${companyB}/documents/${newId()}.pdf`,
        });
      },
      { companyId: companyB, userId: null },
    );

    const visible = await t.db.tenant((tx) => tx.select().from(documents), {
      companyId: companyA,
      userId: null,
    });

    expect(visible.every((d) => d.companyId === companyA)).toBe(true);
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx.insert(documents).values({
            id: newId(),
            companyId: companyA,
            projectId: projectB,
            kind: 'project_summary',
            title: 'x',
            storageKey: `x/${newId()}`,
          }),
        { companyId: companyA, userId: null },
      ),
      /documents_project_fk/,
    );
  });

  it("hides another company's client links and messages", async () => {
    const projectB = newId();
    const documentB = newId();

    await t.db.tenant(
      async (tx) => {
        await tx.insert(projects).values({ id: projectB, companyId: companyB, name: 'B job' });
        await tx.insert(documents).values({
          id: documentB,
          companyId: companyB,
          projectId: projectB,
          kind: 'project_summary',
          title: 'B doc',
          storageKey: `companies/${companyB}/documents/${documentB}.pdf`,
        });
        await tx.insert(clientLinks).values({
          id: newId(),
          companyId: companyB,
          purpose: 'document',
          documentId: documentB,
          expiresAt: new Date(Date.now() + 86_400_000),
        });
        await tx.insert(messages).values({
          id: newId(),
          companyId: companyB,
          channel: 'sms',
          recipient: '+15125550100',
          body: 'hi',
        });
      },
      { companyId: companyB, userId: null },
    );

    const visible = await t.db.tenant(
      async (tx) => ({
        links: await tx.select().from(clientLinks),
        messages: await tx.select().from(messages),
      }),
      { companyId: companyA, userId: null },
    );

    expect(visible.links.every((l) => l.companyId === companyA)).toBe(true);
    expect(visible.messages.every((m) => m.companyId === companyA)).toBe(true);
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx.insert(clientLinks).values({
            id: newId(),
            companyId: companyA,
            purpose: 'document',
            documentId: documentB,
            expiresAt: new Date(),
          }),
        { companyId: companyA, userId: null },
      ),
      /client_links_document_fk/,
    );
  });

  it("hides another company's proposals and refuses an option on one", async () => {
    const projectB = newId();
    const proposalB = newId();

    await t.db.tenant(
      async (tx) => {
        await tx.insert(projects).values({ id: projectB, companyId: companyB, name: 'B job' });
        await tx.insert(proposals).values({
          id: proposalB,
          companyId: companyB,
          projectId: projectB,
          number: 1001,
          title: 'B proposal',
          validDays: 30,
        });
        await tx
          .insert(proposalOptions)
          .values({ id: newId(), companyId: companyB, proposalId: proposalB, name: 'Good' });
      },
      { companyId: companyB, userId: null },
    );

    const visible = await t.db.tenant(
      async (tx) => ({
        proposals: await tx.select().from(proposals),
        options: await tx.select().from(proposalOptions),
      }),
      { companyId: companyA, userId: null },
    );

    expect(visible.proposals.every((p) => p.companyId === companyA)).toBe(true);
    expect(visible.options.every((o) => o.companyId === companyA)).toBe(true);
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx
            .insert(proposalOptions)
            .values({ id: newId(), companyId: companyA, proposalId: proposalB, name: 'x' }),
        { companyId: companyA, userId: null },
      ),
      /proposal_options_proposal_fk/,
    );
  });

  it("hides another company's site surveys and refuses an area on one", async () => {
    const projectB = newId();
    const surveyB = newId();

    await t.db.tenant(
      async (tx) => {
        await tx.insert(projects).values({ id: projectB, companyId: companyB, name: 'B job' });
        await tx
          .insert(siteSurveys)
          .values({ id: surveyB, companyId: companyB, projectId: projectB });
        await tx.insert(siteSurveyAreas).values({
          id: newId(),
          companyId: companyB,
          surveyId: surveyB,
          name: 'Bed',
          kind: 'garden_bed',
        });
        await tx.insert(sitePowerSources).values({
          id: newId(),
          companyId: companyB,
          surveyId: surveyB,
          label: 'Outlet',
          kind: 'outlet',
        });
      },
      { companyId: companyB, userId: null },
    );

    const visible = await t.db.tenant(
      async (tx) => ({
        surveys: await tx.select().from(siteSurveys),
        areas: await tx.select().from(siteSurveyAreas),
        sources: await tx.select().from(sitePowerSources),
      }),
      { companyId: companyA, userId: null },
    );

    expect(visible.surveys.every((r) => r.companyId === companyA)).toBe(true);
    expect(visible.areas.every((r) => r.companyId === companyA)).toBe(true);
    expect(visible.sources.every((r) => r.companyId === companyA)).toBe(true);
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx.insert(siteSurveyAreas).values({
            id: newId(),
            companyId: companyA,
            surveyId: surveyB,
            name: 'x',
            kind: 'other',
          }),
        { companyId: companyA, userId: null },
      ),
      /site_survey_areas_survey_fk/,
    );
  });

  it("hides another company's transformers and wire runs and refuses a run on one", async () => {
    const projectB = newId();
    const surveyB = newId();
    const transformerB = newId();
    const runB = newId();
    const fixtureId = newId();
    const brandId = newId();

    await t.db.system(async (tx) => {
      await tx.insert(fixtureBrands).values({ id: brandId, name: `Wiring ${brandId}` });
      await tx
        .insert(fixtures)
        .values({ id: fixtureId, brandId, model: 'P1', name: 'Path', fixtureType: 'path' });
    });
    await t.db.tenant(
      async (tx) => {
        await tx.insert(projects).values({ id: projectB, companyId: companyB, name: 'B job' });
        await tx
          .insert(siteSurveys)
          .values({ id: surveyB, companyId: companyB, projectId: projectB });
        await tx.insert(siteTransformers).values({
          id: transformerB,
          companyId: companyB,
          surveyId: surveyB,
          label: 'T1',
          capacityW: 300,
        });
        await tx.insert(siteWireRuns).values({
          id: runB,
          companyId: companyB,
          surveyId: surveyB,
          transformerId: transformerB,
          label: 'Run',
        });
        await tx.insert(siteWireRunFixtures).values({
          id: newId(),
          companyId: companyB,
          runId: runB,
          position: 0,
          fixtureId,
          distanceFt: 20,
        });
      },
      { companyId: companyB, userId: null },
    );

    const visible = await t.db.tenant(
      async (tx) => ({
        transformers: await tx.select().from(siteTransformers),
        runs: await tx.select().from(siteWireRuns),
        stops: await tx.select().from(siteWireRunFixtures),
      }),
      { companyId: companyA, userId: null },
    );

    expect(visible.transformers.every((r) => r.companyId === companyA)).toBe(true);
    expect(visible.runs.every((r) => r.companyId === companyA)).toBe(true);
    expect(visible.stops.every((r) => r.companyId === companyA)).toBe(true);
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx.insert(siteWireRunFixtures).values({
            id: newId(),
            companyId: companyA,
            runId: runB,
            position: 1,
            fixtureId,
            distanceFt: 5,
          }),
        { companyId: companyA, userId: null },
      ),
      /site_wire_run_fixtures_run_fk/,
    );
  });

  it("hides another company's lighting plans and refuses wiring a fixture to one", async () => {
    const projectB = newId();
    const surveyB = newId();
    const transformerB = newId();
    const wireRunB = newId();
    const planB = newId();
    const planRunB = newId();
    const fixtureId = newId();
    const brandId = newId();
    const projectA = newId();
    const planA = newId();
    const planFixtureA = newId();

    await t.db.system(async (tx) => {
      await tx.insert(fixtureBrands).values({ id: brandId, name: `Plan ${brandId}` });
      await tx
        .insert(fixtures)
        .values({ id: fixtureId, brandId, model: 'P1', name: 'Path', fixtureType: 'path' });
    });
    await t.db.tenant(
      async (tx) => {
        await tx.insert(projects).values({ id: projectB, companyId: companyB, name: 'B job' });
        await tx
          .insert(siteSurveys)
          .values({ id: surveyB, companyId: companyB, projectId: projectB });
        await tx.insert(siteTransformers).values({
          id: transformerB,
          companyId: companyB,
          surveyId: surveyB,
          label: 'T1',
          capacityW: 300,
        });
        await tx.insert(siteWireRuns).values({
          id: wireRunB,
          companyId: companyB,
          surveyId: surveyB,
          transformerId: transformerB,
          label: 'Run',
        });
        await tx.insert(lightingPlans).values({
          id: planB,
          companyId: companyB,
          projectId: projectB,
          width: 100,
          height: 100,
        });
        await tx.insert(planZones).values({
          id: newId(),
          companyId: companyB,
          planId: planB,
          name: 'Front',
          points: [
            { x: 0, y: 0 },
            { x: 1, y: 0 },
            { x: 1, y: 1 },
          ],
        });
        await tx
          .insert(planWireRuns)
          .values({ id: planRunB, companyId: companyB, planId: planB, wireRunId: wireRunB });
      },
      { companyId: companyB, userId: null },
    );
    await t.db.tenant(
      async (tx) => {
        await tx.insert(projects).values({ id: projectA, companyId: companyA, name: 'A job' });
        await tx.insert(lightingPlans).values({
          id: planA,
          companyId: companyA,
          projectId: projectA,
          width: 100,
          height: 100,
        });
        await tx
          .insert(planFixtures)
          .values({ id: planFixtureA, companyId: companyA, planId: planA, fixtureId, x: 1, y: 1 });
      },
      { companyId: companyA, userId: null },
    );

    const visible = await t.db.tenant(
      async (tx) => ({
        plans: await tx.select().from(lightingPlans),
        zones: await tx.select().from(planZones),
        runs: await tx.select().from(planWireRuns),
      }),
      { companyId: companyA, userId: null },
    );

    expect(visible.plans.every((r) => r.companyId === companyA)).toBe(true);
    expect(visible.zones.every((r) => r.companyId === companyA)).toBe(true);
    expect(visible.runs.every((r) => r.companyId === companyA)).toBe(true);
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx.insert(planRunFixtures).values({
            id: newId(),
            companyId: companyA,
            runId: planRunB,
            planFixtureId: planFixtureA,
          }),
        { companyId: companyA, userId: null },
      ),
      /plan_run_fixtures_run_fk/,
    );
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx.insert(planWireRuns).values({
            id: newId(),
            companyId: companyA,
            planId: planA,
            wireRunId: wireRunB,
          }),
        { companyId: companyA, userId: null },
      ),
      /plan_wire_runs_wire_run_fk/,
    );
  });

  it("hides another company's leads, appointments and feeds, and refuses cross-company links", async () => {
    const sourceB = newId();
    const leadB = newId();
    const appointmentB = newId();
    const starts = new Date('2030-01-01T15:00:00Z');
    const ends = new Date('2030-01-01T16:00:00Z');

    await t.db.tenant(
      async (tx) => {
        await tx.insert(leadSources).values({
          id: sourceB,
          companyId: companyB,
          name: 'B form',
          kind: 'website_form',
          formKey: `b-${sourceB}`,
        });
        await tx
          .insert(leads)
          .values({ id: leadB, companyId: companyB, name: 'B lead', sourceId: sourceB });
        await tx.insert(appointments).values({
          id: appointmentB,
          companyId: companyB,
          type: 'consultation',
          title: 'B visit',
          startsAt: starts,
          endsAt: ends,
          leadId: leadB,
        });
      },
      { companyId: companyB, userId: null },
    );

    const visible = await t.db.tenant(
      async (tx) => ({
        sources: await tx.select().from(leadSources),
        leads: await tx.select().from(leads),
        appointments: await tx.select().from(appointments),
        assignees: await tx.select().from(appointmentAssignees),
        feeds: await tx.select().from(calendarFeeds),
      }),
      { companyId: companyA, userId: null },
    );

    expect(visible.sources.every((row) => row.companyId === companyA)).toBe(true);
    expect(visible.leads.every((row) => row.companyId === companyA)).toBe(true);
    expect(visible.appointments.every((row) => row.companyId === companyA)).toBe(true);
    expect(visible.assignees.every((row) => row.companyId === companyA)).toBe(true);
    expect(visible.feeds.every((row) => row.companyId === companyA)).toBe(true);

    // Company A can't book B's lead, put a lead on B's source, or assign itself to B's appointment.
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx.insert(appointments).values({
            id: newId(),
            companyId: companyA,
            type: 'consultation',
            title: 'x',
            startsAt: starts,
            endsAt: ends,
            leadId: leadB,
          }),
        { companyId: companyA, userId: null },
      ),
      /appointments_lead_fk/,
    );
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx
            .insert(leads)
            .values({ id: newId(), companyId: companyA, name: 'x', sourceId: sourceB }),
        { companyId: companyA, userId: null },
      ),
      /leads_source_fk/,
    );
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx
            .insert(appointmentAssignees)
            .values({ companyId: companyA, appointmentId: appointmentB, userId: userA }),
        { companyId: companyA, userId: null },
      ),
      /appointment_assignees_appointment_fk/,
    );

    // Nor assign someone who isn't a member of A (user A is not a member of B).
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx
            .insert(appointmentAssignees)
            .values({ companyId: companyB, appointmentId: appointmentB, userId: userA }),
        { companyId: companyB, userId: null },
      ),
      /appointment_assignees_member_fk/,
    );
  });

  it("hides another company's videos and avatars, and refuses a video of another company's render", async () => {
    const projectB = newId();
    const sceneB = newId();
    const photoB = newId();
    const renderB = newId();
    const presenterB = newId();
    const videoB = newId();

    await t.db.tenant(
      async (tx) => {
        await tx.insert(projects).values({ id: projectB, companyId: companyB, name: 'B job' });
        await tx.insert(mediaAssets).values({
          id: photoB,
          companyId: companyB,
          projectId: projectB,
          kind: 'site_photo',
          status: 'ready',
          storageKey: `companies/${companyB}/projects/${projectB}/media/${photoB}.jpg`,
          contentType: 'image/jpeg',
        });
        await tx
          .insert(scenes)
          .values({ id: sceneB, companyId: companyB, projectId: projectB, name: 'Front' });
        await tx.insert(renders).values({
          id: renderB,
          companyId: companyB,
          projectId: projectB,
          sceneId: sceneB,
          sourceMediaId: photoB,
          jobId: newId(),
          design: [],
          prompt: 'night',
          provider: 'fake',
          model: 'none',
        });
        await tx
          .insert(videoPresenters)
          .values({ id: presenterB, companyId: companyB, name: 'B rep', avatarId: 'avatar_b' });
        await tx.insert(designVideos).values({
          id: videoB,
          companyId: companyB,
          projectId: projectB,
          renderId: renderB,
          kind: 'presenter',
          presenterId: presenterB,
          script: 'Hi',
          provider: 'fake',
          model: 'none',
          jobId: newId(),
        });
      },
      { companyId: companyB, userId: null },
    );

    const visible = await t.db.tenant(
      async (tx) => ({
        presenters: await tx.select().from(videoPresenters),
        videos: await tx.select().from(designVideos),
      }),
      { companyId: companyA, userId: null },
    );

    expect(visible.presenters.every((row) => row.companyId === companyA)).toBe(true);
    expect(visible.videos.every((row) => row.companyId === companyA)).toBe(true);

    // Company A can't make a video of B's render, nor present with B's avatar.
    const projectA = newId();

    await t.db.tenant(
      (tx) => tx.insert(projects).values({ id: projectA, companyId: companyA, name: 'A job' }),
      { companyId: companyA, userId: null },
    );
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx.insert(designVideos).values({
            id: newId(),
            companyId: companyA,
            projectId: projectA,
            renderId: renderB,
            kind: 'motion',
            style: 'night_drift',
            provider: 'fake',
            model: 'none',
            jobId: newId(),
          }),
        { companyId: companyA, userId: null },
      ),
      /design_videos_render_fk/,
    );
    await expectDbError(
      t.db
        .tenant(
          (tx) =>
            tx
              .update(videoPresenters)
              .set({ name: 'taken' })
              .where(sql`id = ${presenterB}`)
              .returning(),
          { companyId: companyA, userId: null },
        )
        .then((rows) => {
          if (rows.length === 0) {
            throw new Error('no rows updated');
          }
        }),
      /no rows updated/,
    );
  });

  it('hides signatures from other companies and never lets them change', async () => {
    const rows = await t.db.tenant((tx) => tx.select().from(proposalSignatures), {
      companyId: companyA,
      userId: null,
    });

    expect(rows.every((r) => r.companyId === companyA)).toBe(true);

    for (const statement of [
      sql`UPDATE proposal_signatures SET signer_name = 'forged'`,
      sql`DELETE FROM proposal_signatures`,
    ]) {
      await expectDbError(
        t.db.tenant((tx) => tx.execute(statement), { companyId: companyA, userId: null }),
        /permission denied/,
      );
      await expectDbError(
        t.db.system((tx) => tx.execute(statement)),
        /permission denied/,
      );
    }
  });

  it('lets the app role read the global catalog but never change it', async () => {
    await expectDbError(
      t.db.tenant(
        (tx) => tx.insert(fixtureBrands).values({ id: newId(), name: `Forged ${newId()}` }),
        { companyId: companyA, userId: null },
      ),
      /permission denied/,
    );
    await expect(
      t.db.tenant((tx) => tx.select().from(fixtures).limit(1), {
        companyId: companyA,
        userId: null,
      }),
    ).resolves.toBeDefined();
  });

  it("hides another company's subscription, usage and Stripe events, and keeps plans staff-only", async () => {
    const [plan] = await t.db.system((tx) => tx.select().from(plans).limit(1));

    await t.db.tenant(
      async (tx) => {
        await tx
          .insert(companySubscriptions)
          .values({ companyId: companyB, planId: plan!.id, status: 'active' })
          .onConflictDoNothing();
        await tx
          .insert(usageCounters)
          .values({ companyId: companyB, metric: 'render', period: '2026-12', count: 3 })
          .onConflictDoNothing();
        await tx.insert(stripeEvents).values({
          id: `evt_${newId()}`,
          companyId: companyB,
          type: 'customer.subscription.updated',
          livemode: false,
          stripeCreatedAt: new Date(),
          payload: {},
        });
      },
      { companyId: companyB, userId: null },
    );

    const visible = await t.db.tenant(
      async (tx) => ({
        subscriptions: await tx.select().from(companySubscriptions),
        usage: await tx.select().from(usageCounters),
        events: await tx.select().from(stripeEvents),
      }),
      { companyId: companyA, userId: null },
    );

    expect(visible.subscriptions.every((row) => row.companyId === companyA)).toBe(true);
    expect(visible.usage.every((row) => row.companyId === companyA)).toBe(true);
    expect(visible.events.every((row) => row.companyId === companyA)).toBe(true);

    // Company A can't give itself B's usage or a free plan change through the app role.
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx
            .insert(usageCounters)
            .values({ companyId: companyB, metric: 'video', period: '2026-12', count: 0 }),
        { companyId: companyA, userId: null },
      ),
      /row-level security/,
    );
    await expectDbError(
      t.db.tenant((tx) => tx.execute(sql`UPDATE plans SET monthly_price_cents = 0`), {
        companyId: companyA,
        userId: null,
      }),
      /permission denied/,
    );
  });

  it("hides another company's invoices, payments and payment account, and refuses paying B's invoice", async () => {
    const projectB = newId();
    const invoiceB = newId();

    await t.db.tenant(
      async (tx) => {
        await tx.insert(projects).values({ id: projectB, companyId: companyB, name: 'B job' });
        await tx.insert(invoices).values({
          id: invoiceB,
          companyId: companyB,
          projectId: projectB,
          kind: 'other',
          title: 'B invoice',
          currency: 'USD',
          totalCents: 1000,
        });
        await tx.insert(payments).values({
          id: newId(),
          companyId: companyB,
          invoiceId: invoiceB,
          amountCents: 1000,
          currency: 'USD',
          method: 'cash',
          status: 'succeeded',
          receivedAt: new Date(),
        });
        await tx
          .insert(paymentAccounts)
          .values({ companyId: companyB, stripeAccountId: `acct_${newId()}`, country: 'US' })
          .onConflictDoNothing();
      },
      { companyId: companyB, userId: null },
    );

    const visible = await t.db.tenant(
      async (tx) => ({
        invoices: await tx.select().from(invoices),
        payments: await tx.select().from(payments),
        accounts: await tx.select().from(paymentAccounts),
      }),
      { companyId: companyA, userId: null },
    );

    expect(visible.invoices.every((row) => row.companyId === companyA)).toBe(true);
    expect(visible.payments.every((row) => row.companyId === companyA)).toBe(true);
    expect(visible.accounts.every((row) => row.companyId === companyA)).toBe(true);

    // A payment of company A can't point at B's invoice.
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx.insert(payments).values({
            id: newId(),
            companyId: companyA,
            invoiceId: invoiceB,
            amountCents: 1000,
            currency: 'USD',
            method: 'cash',
            status: 'succeeded',
            receivedAt: new Date(),
          }),
        { companyId: companyA, userId: null },
      ),
      /payments_invoice_fk/,
    );
  });

  it("hides another company's supplier orders and refuses a line on one", async () => {
    const projectB = newId();
    const orderB = newId();
    const supplierId = newId();

    await t.db.system((tx) =>
      tx.insert(suppliers).values({ id: supplierId, name: `Order supplier ${supplierId}` }),
    );
    await t.db.tenant(
      async (tx) => {
        await tx.insert(projects).values({ id: projectB, companyId: companyB, name: 'B job' });
        await tx.insert(purchaseOrders).values({
          id: orderB,
          companyId: companyB,
          projectId: projectB,
          supplierId,
          number: 1001,
          currency: 'USD',
        });
        await tx.insert(purchaseOrderLines).values({
          id: newId(),
          companyId: companyB,
          orderId: orderB,
          itemType: 'custom',
          description: 'Stakes',
          quantity: 4,
        });
      },
      { companyId: companyB, userId: null },
    );

    const visible = await t.db.tenant(
      async (tx) => ({
        orders: await tx.select().from(purchaseOrders),
        lines: await tx.select().from(purchaseOrderLines),
      }),
      { companyId: companyA, userId: null },
    );

    expect(visible.orders.every((row) => row.companyId === companyA)).toBe(true);
    expect(visible.lines.every((row) => row.companyId === companyA)).toBe(true);

    // A line of company A can't hang off B's order.
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx.insert(purchaseOrderLines).values({
            id: newId(),
            companyId: companyA,
            orderId: orderB,
            itemType: 'custom',
            description: 'Sneaky',
            quantity: 1,
          }),
        { companyId: companyA, userId: null },
      ),
      /purchase_order_lines_order_fk/,
    );
  });

  it("hides another company's install jobs and refuses a checklist item on one", async () => {
    const projectB = newId();
    const jobB = newId();

    await t.db.tenant(
      async (tx) => {
        await tx.insert(projects).values({ id: projectB, companyId: companyB, name: 'B install' });
        await tx.insert(checklistTemplates).values({
          id: newId(),
          companyId: companyB,
          name: 'B steps',
          items: [{ title: 'Dig', section: null, required: true }],
        });
        await tx.insert(installJobs).values({
          id: jobB,
          companyId: companyB,
          projectId: projectB,
          title: 'Install: B',
        });
        await tx.insert(installChecklistItems).values({
          id: newId(),
          companyId: companyB,
          installJobId: jobB,
          title: 'Dig',
        });
        await tx.insert(installMaterials).values({
          id: newId(),
          companyId: companyB,
          installJobId: jobB,
          itemType: 'custom',
          description: 'Cable',
          quantity: 50,
        });
        await tx.insert(asBuiltChanges).values({
          id: newId(),
          companyId: companyB,
          installJobId: jobB,
          kind: 'removed',
          planFixtureId: newId(),
        });
      },
      { companyId: companyB, userId: null },
    );

    const visible = await t.db.tenant(
      async (tx) => [
        ...(await tx.select({ companyId: checklistTemplates.companyId }).from(checklistTemplates)),
        ...(await tx.select({ companyId: installJobs.companyId }).from(installJobs)),
        ...(await tx.select({ companyId: installCrew.companyId }).from(installCrew)),
        ...(await tx
          .select({ companyId: installChecklistItems.companyId })
          .from(installChecklistItems)),
        ...(await tx.select({ companyId: installPhotos.companyId }).from(installPhotos)),
        ...(await tx.select({ companyId: installMaterials.companyId }).from(installMaterials)),
        ...(await tx.select({ companyId: asBuiltChanges.companyId }).from(asBuiltChanges)),
      ],
      { companyId: companyA, userId: null },
    );

    expect(visible.every((row) => row.companyId === companyA)).toBe(true);

    // A checklist item of company A can't hang off B's job.
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx.insert(installChecklistItems).values({
            id: newId(),
            companyId: companyA,
            installJobId: jobB,
            title: 'Sneaky',
          }),
        { companyId: companyA, userId: null },
      ),
      /install_checklist_items_job_fk/,
    );
  });

  it("hides another company's handovers and keeps sign-offs unchangeable", async () => {
    const projectB = newId();
    const jobB = newId();
    const handoverB = newId();

    await t.db.tenant(
      async (tx) => {
        await tx.insert(projects).values({ id: projectB, companyId: companyB, name: 'B handover' });
        await tx.insert(installJobs).values({
          id: jobB,
          companyId: companyB,
          projectId: projectB,
          title: 'Install: B',
        });
        await tx.insert(handovers).values({
          id: handoverB,
          companyId: companyB,
          projectId: projectB,
          installJobId: jobB,
        });
        await tx.insert(fixtureAiming).values({
          id: newId(),
          companyId: companyB,
          handoverId: handoverB,
          planFixtureId: newId(),
          aimDeg: 90,
        });
        await tx.insert(punchItems).values({
          id: newId(),
          companyId: companyB,
          handoverId: handoverB,
          title: 'Re-aim',
        });
        await tx.insert(handoverSignoffs).values({
          id: newId(),
          companyId: companyB,
          handoverId: handoverB,
          signerName: 'B client',
          method: 'typed',
          consentText: 'I agree',
          summarySha256: '0'.repeat(64),
          signedBy: newId(),
        });
      },
      { companyId: companyB, userId: null },
    );

    const visible = await t.db.tenant(
      async (tx) => [
        ...(await tx.select({ companyId: handovers.companyId }).from(handovers)),
        ...(await tx.select({ companyId: fixtureAiming.companyId }).from(fixtureAiming)),
        ...(await tx.select({ companyId: punchItems.companyId }).from(punchItems)),
        ...(await tx.select({ companyId: handoverSignoffs.companyId }).from(handoverSignoffs)),
      ],
      { companyId: companyA, userId: null },
    );

    expect(visible.every((row) => row.companyId === companyA)).toBe(true);

    // A punch item of company A can't hang off B's handover.
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx.insert(punchItems).values({
            id: newId(),
            companyId: companyA,
            handoverId: handoverB,
            title: 'Sneaky',
          }),
        { companyId: companyA, userId: null },
      ),
      /punch_items_handover_fk/,
    );
    await expectDbError(
      t.db.tenant(
        (tx) => tx.execute(sql`UPDATE handover_signoffs SET signer_name = 'Someone else'`),
        { companyId: companyB, userId: null },
      ),
      /permission denied/,
    );
    await expectDbError(
      t.db.tenant((tx) => tx.execute(sql`DELETE FROM handover_signoffs`), {
        companyId: companyB,
        userId: null,
      }),
      /permission denied/,
    );
  });

  it("hides another company's asset register, service plans and visits", async () => {
    const customerB = newId();
    const propertyB = newId();
    const projectB = newId();
    const assetB = newId();
    const planB = newId();
    const agreementB = newId();
    const visitB = newId();

    await t.db.tenant(
      async (tx) => {
        await tx.insert(customers).values({ id: customerB, companyId: companyB, name: 'B client' });
        await tx
          .insert(properties)
          .values({ id: propertyB, companyId: companyB, customerId: customerB });
        await tx.insert(projects).values({
          id: projectB,
          companyId: companyB,
          name: 'B care',
          propertyId: propertyB,
        });
        await tx.insert(installedAssets).values({
          id: assetB,
          companyId: companyB,
          propertyId: propertyB,
          kind: 'fixture',
          name: 'B up light',
          installedOn: '2027-03-01',
        });
        await tx.insert(warrantyClaims).values({
          id: newId(),
          companyId: companyB,
          assetId: assetB,
          propertyId: propertyB,
          cover: 'product',
          issue: 'Out',
          inWarranty: true,
        });
        await tx.insert(servicePlans).values({
          id: planB,
          companyId: companyB,
          name: 'B plan',
          visitsPerYear: 2,
          priceCents: 10000,
        });
        await tx.insert(serviceAgreements).values({
          id: agreementB,
          companyId: companyB,
          propertyId: propertyB,
          projectId: projectB,
          planId: planB,
          planName: 'B plan',
          visitsPerYear: 2,
          priceCents: 10000,
          currency: 'USD',
          termMonths: 12,
          startsOn: '2027-03-01',
          termStartsOn: '2027-03-01',
          termEndsOn: '2028-02-29',
        });
        await tx.insert(serviceVisits).values({
          id: visitB,
          companyId: companyB,
          propertyId: propertyB,
          projectId: projectB,
          agreementId: agreementB,
          kind: 'maintenance',
          title: 'B visit',
        });
        await tx.insert(serviceVisitItems).values({
          id: newId(),
          companyId: companyB,
          visitId: visitB,
          assetId: assetB,
          action: 'cleaned',
        });
      },
      { companyId: companyB, userId: null },
    );
    await t.db.system((tx) =>
      tx.insert(careReminders).values({
        id: newId(),
        companyId: companyB,
        kind: 'visit_due',
        targetId: agreementB,
        dueOn: '2027-09-01',
      }),
    );

    const visible = await t.db.tenant(
      async (tx) => [
        ...(await tx.select({ companyId: installedAssets.companyId }).from(installedAssets)),
        ...(await tx.select({ companyId: warrantyClaims.companyId }).from(warrantyClaims)),
        ...(await tx.select({ companyId: servicePlans.companyId }).from(servicePlans)),
        ...(await tx.select({ companyId: serviceAgreements.companyId }).from(serviceAgreements)),
        ...(await tx.select({ companyId: serviceVisits.companyId }).from(serviceVisits)),
        ...(await tx.select({ companyId: serviceVisitItems.companyId }).from(serviceVisitItems)),
        ...(await tx.select({ companyId: careReminders.companyId }).from(careReminders)),
      ],
      { companyId: companyA, userId: null },
    );

    expect(visible.every((row) => row.companyId === companyA)).toBe(true);

    // Company A can't log work against B's asset, or sign B's property up to a plan.
    await expectDbError(
      t.db.tenant(
        async (tx) => {
          const visitA = newId();
          const [project] = await tx.select().from(projects).limit(1);

          await tx.insert(serviceVisits).values({
            id: visitA,
            companyId: companyA,
            propertyId: propertyB,
            projectId: project?.id ?? newId(),
            kind: 'repair',
            title: 'Sneaky',
          });
        },
        { companyId: companyA, userId: null },
      ),
      /service_visits_(property|project)_fk/,
    );
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx.insert(serviceVisitItems).values({
            id: newId(),
            companyId: companyA,
            visitId: visitB,
            action: 'cleaned',
          }),
        { companyId: companyA, userId: null },
      ),
      /service_visit_items_visit_fk/,
    );
    // Reminders are the worker's: the app can read its own, never write one.
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx.insert(careReminders).values({
            id: newId(),
            companyId: companyA,
            kind: 'visit_due',
            targetId: newId(),
            dueOn: '2027-09-01',
          }),
        { companyId: companyA, userId: null },
      ),
      /permission denied/,
    );
  });

  it("hides another company's smart controllers, zones, schedules and commands", async () => {
    const customerB = newId();
    const propertyB = newId();
    const controllerB = newId();
    const zoneB = newId();

    await t.db.tenant(
      async (tx) => {
        await tx.insert(customers).values({ id: customerB, companyId: companyB, name: 'B client' });
        await tx
          .insert(properties)
          .values({ id: propertyB, companyId: companyB, customerId: customerB });
        await tx.insert(lightingControllers).values({
          id: controllerB,
          companyId: companyB,
          propertyId: propertyB,
          provider: 'fake',
          externalId: `fake-tenancy-${controllerB}`,
          serialNumber: 'FAKE-B',
          name: 'B hub',
          timezone: 'America/Chicago',
        });
        await tx.insert(controllerZones).values({
          id: zoneB,
          companyId: companyB,
          controllerId: controllerB,
          channel: 1,
          name: 'B zone',
        });
        await tx.insert(controllerSchedules).values({
          id: newId(),
          companyId: companyB,
          controllerId: controllerB,
          name: 'B schedule',
          days: [1],
          onTrigger: 'sunset',
          offTrigger: 'time',
          offTime: '23:00',
        });
        await tx.insert(controllerCommands).values({
          id: newId(),
          companyId: companyB,
          controllerId: controllerB,
          kind: 'refresh',
        });
      },
      { companyId: companyB, userId: null },
    );

    const visible = await t.db.tenant(
      async (tx) => [
        ...(await tx
          .select({ companyId: lightingControllers.companyId })
          .from(lightingControllers)),
        ...(await tx.select({ companyId: controllerZones.companyId }).from(controllerZones)),
        ...(await tx
          .select({ companyId: controllerSchedules.companyId })
          .from(controllerSchedules)),
        ...(await tx.select({ companyId: controllerCommands.companyId }).from(controllerCommands)),
      ],
      { companyId: companyA, userId: null },
    );

    expect(visible.every((row) => row.companyId === companyA)).toBe(true);

    // Company A can't hang a zone or a command on B's controller, or link one at B's property.
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx.insert(controllerZones).values({
            id: newId(),
            companyId: companyA,
            controllerId: controllerB,
            channel: 2,
            name: 'Sneaky',
          }),
        { companyId: companyA, userId: null },
      ),
      /controller_zones_controller_fk/,
    );
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx.insert(controllerCommands).values({
            id: newId(),
            companyId: companyA,
            controllerId: controllerB,
            kind: 'all_on',
          }),
        { companyId: companyA, userId: null },
      ),
      /controller_commands_controller_fk/,
    );
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx.insert(lightingControllers).values({
            id: newId(),
            companyId: companyA,
            propertyId: propertyB,
            provider: 'fake',
            externalId: `fake-tenancy-${newId()}`,
            serialNumber: 'FAKE-A',
            name: 'Sneaky',
            timezone: 'America/Chicago',
          }),
        { companyId: companyA, userId: null },
      ),
      /lighting_controllers_property_fk/,
    );
    // Controllers are unlinked, never deleted.
    await expectDbError(
      t.db.tenant((tx) => tx.execute(sql`DELETE FROM lighting_controllers`), {
        companyId: companyB,
        userId: null,
      }),
      /permission denied/,
    );
  });

  it("hides another company's marketplace carts and refuses a line in one", async () => {
    const supplierId = newId();
    const brandId = newId();
    const fixtureId = newId();
    const offerId = newId();
    const secondOfferId = newId();
    const cartB = newId();
    const line = { supplierItemId: offerId, quantity: 1, unitPriceCents: 100, currency: 'USD' };

    await t.db.system(async (tx) => {
      await tx.insert(suppliers).values({ id: supplierId, name: `Cart supplier ${supplierId}` });
      await tx.insert(fixtureBrands).values({ id: brandId, name: `Cart brand ${brandId}` });
      await tx
        .insert(fixtures)
        .values({ id: fixtureId, brandId, model: 'C', name: 'C', fixtureType: 'path' });
      await tx
        .insert(supplierItems)
        .values({ id: offerId, supplierId, fixtureId, sku: 'C', unitPriceCents: 100 });

      const otherFixtureId = newId();

      await tx
        .insert(fixtures)
        .values({ id: otherFixtureId, brandId, model: 'D', name: 'D', fixtureType: 'path' });
      await tx.insert(supplierItems).values({
        id: secondOfferId,
        supplierId,
        fixtureId: otherFixtureId,
        sku: 'D',
        unitPriceCents: 100,
      });
    });
    await t.db.tenant(
      async (tx) => {
        await tx.insert(marketplaceCarts).values({ id: cartB, companyId: companyB, userId: userA });
        await tx
          .insert(marketplaceCartLines)
          .values({ ...line, id: newId(), companyId: companyB, cartId: cartB });
      },
      { companyId: companyB, userId: null },
    );

    const visible = await t.db.tenant(
      async (tx) => [
        ...(await tx.select({ companyId: marketplaceCarts.companyId }).from(marketplaceCarts)),
        ...(await tx
          .select({ companyId: marketplaceCartLines.companyId })
          .from(marketplaceCartLines)),
      ],
      { companyId: companyA, userId: null },
    );

    expect(visible).toEqual([]);
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx.insert(marketplaceCartLines).values({
            ...line,
            supplierItemId: secondOfferId,
            id: newId(),
            companyId: companyA,
            cartId: cartB,
          }),
        { companyId: companyA, userId: null },
      ),
      /marketplace_cart_lines_cart_fk/,
    );
    // Contractors read prices, only staff change them.
    await expectDbError(
      t.db.tenant((tx) => tx.execute(sql`UPDATE supplier_items SET unit_price_cents = 1`), {
        companyId: companyA,
        userId: null,
      }),
      /permission denied/,
    );
  });

  it("hides another company's team invites and refuses to write or email one", async () => {
    const inviteB = newId();
    const invite = {
      email: 'crew@example.com',
      role: 'installer',
      expiresAt: new Date(Date.now() + 86_400_000),
    };

    await t.db.tenant(
      (tx) => tx.insert(companyInvites).values({ ...invite, id: inviteB, companyId: companyB }),
      { companyId: companyB, userId: null },
    );
    const visible = await t.db.tenant((tx) => tx.select().from(companyInvites), {
      companyId: companyA,
      userId: userA,
    });

    expect(visible).toEqual([]);
    await expectDbError(
      t.db.tenant(
        (tx) => tx.insert(companyInvites).values({ ...invite, id: newId(), companyId: companyB }),
        { companyId: companyA, userId: null },
      ),
      /row-level security/,
    );
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx.insert(messages).values({
            id: newId(),
            companyId: companyA,
            channel: 'email',
            recipient: 'crew@example.com',
            subject: 'Join',
            body: 'Join',
            inviteId: inviteB,
          }),
        { companyId: companyA, userId: null },
      ),
      /messages_invite_fk/,
    );
  });

  it("hides another company's CompanyCam account, links and photos, and refuses a link to its project", async () => {
    const projectB = newId();
    const link = {
      projectId: projectB,
      externalProjectId: '501',
      externalName: 'Oak Hill',
    };

    await t.db.tenant(
      async (tx) => {
        await tx.insert(projects).values({ id: projectB, companyId: companyB, name: 'B job' });
        await tx.insert(companycamConnections).values({
          id: newId(),
          companyId: companyB,
          externalCompanyId: '700',
          externalCompanyName: 'B on CompanyCam',
          accessTokenSealed: 'sealed',
          refreshTokenSealed: 'sealed',
          tokenExpiresAt: new Date(),
        });
        await tx
          .insert(companycamProjectLinks)
          .values({ ...link, id: newId(), companyId: companyB });
        await tx.insert(companycamPhotos).values({
          id: newId(),
          companyId: companyB,
          projectId: projectB,
          externalPhotoId: '1',
          skipReason: 'too_large',
        });
      },
      { companyId: companyB, userId: null },
    );

    const visible = await t.db.tenant(
      async (tx) => [
        ...(await tx.select({ id: companycamConnections.id }).from(companycamConnections)),
        ...(await tx.select({ id: companycamProjectLinks.id }).from(companycamProjectLinks)),
        ...(await tx.select({ id: companycamPhotos.id }).from(companycamPhotos)),
      ],
      { companyId: companyA, userId: null },
    );

    expect(visible).toEqual([]);
    await t.db.tenant(
      (tx) =>
        tx.delete(companycamProjectLinks).where(eq(companycamProjectLinks.companyId, companyB)),
      { companyId: companyB, userId: null },
    );
    await expectDbError(
      t.db.tenant(
        (tx) =>
          tx.insert(companycamProjectLinks).values({ ...link, id: newId(), companyId: companyA }),
        { companyId: companyA, userId: null },
      ),
      /companycam_project_links_project_fk/,
    );
  });

  it("hides another company's content reports and refuses reports on its projects", async () => {
    const projectB = newId();
    const renderB = newId();
    const report = { projectId: projectB, renderId: renderB, reason: 'other' as const };

    await t.db.tenant(
      async (tx) => {
        await tx.insert(projects).values({ id: projectB, companyId: companyB, name: 'B job' });

        const sceneId = newId();
        const jobId = newId();
        const photoId = newId();

        await tx
          .insert(scenes)
          .values({ id: sceneId, companyId: companyB, projectId: projectB, name: 'Front' });
        await tx.insert(mediaAssets).values({
          id: photoId,
          companyId: companyB,
          projectId: projectB,
          kind: 'site_photo',
          status: 'ready',
          storageKey: `companies/${companyB}/${photoId}.jpg`,
          contentType: 'image/jpeg',
        });
        await tx.insert(jobs).values({
          id: jobId,
          companyId: companyB,
          type: 'render.generate',
          queue: 'render',
          deadlineAt: new Date(),
        });
        await tx.insert(renders).values({
          id: renderB,
          companyId: companyB,
          projectId: projectB,
          sceneId,
          jobId,
          sourceMediaId: photoId,
          design: [],
          prompt: 'p',
          provider: 'fake',
          model: 'm',
        });
        await tx.insert(contentReports).values({ ...report, id: newId(), companyId: companyB });
      },
      { companyId: companyB, userId: null },
    );

    const visible = await t.db.tenant((tx) => tx.select().from(contentReports), {
      companyId: companyA,
      userId: null,
    });

    expect(visible).toEqual([]);
    await expectDbError(
      t.db.tenant(
        (tx) => tx.insert(contentReports).values({ ...report, id: newId(), companyId: companyA }),
        { companyId: companyA, userId: null },
      ),
      /content_reports_(project|render)_fk/,
    );
  });

  it('never shows account deletions or company closures to the app role, nor lets it erase', async () => {
    for (const query of [
      sql`SELECT * FROM account_deletions`,
      sql`SELECT * FROM company_closures`,
      sql`SELECT erase_closed_company(${companyA})`,
    ]) {
      await expectDbError(
        t.db.tenant((tx) => tx.execute(query), { companyId: companyA, userId: userA }),
        /permission denied/,
      );
    }
  });

  it('refuses to erase a company that is not closed, even for the system role', async () => {
    await expectDbError(
      t.db.system((tx) => tx.execute(sql`SELECT erase_closed_company(${companyA})`)),
      /is not due to be erased/,
    );
  });

  it('shows AI permissions to the person and their company only, and lets no request write them', async () => {
    const id = crypto.randomUUID();

    await t.db.system((tx) =>
      tx.insert(aiPermissions).values({
        id,
        userId: userA,
        feature: 'night_render',
        disclosureVersion: 'test',
      }),
    );

    const seenBy = async (scope: { companyId: string | null; userId: string | null }) =>
      (await t.db.tenant((tx) => tx.select().from(aiPermissions), scope)).map((row) => row.id);

    expect(await seenBy({ companyId: null, userId: userA })).toEqual([id]);
    expect(await seenBy({ companyId: companyA, userId: null })).toEqual([id]);
    expect(await seenBy({ companyId: companyB, userId: null })).toEqual([]);
    expect(await seenBy({ companyId: null, userId: null })).toEqual([]);
    await expectDbError(
      t.db.tenant((tx) => tx.execute(sql`UPDATE ai_permissions SET withdrawn_at = NULL`), {
        companyId: companyA,
        userId: userA,
      }),
      /permission denied/,
    );
  });

  it('keeps the audit log append-only for the app role', async () => {
    await expectDbError(
      t.db.tenant((tx) => tx.execute(sql`UPDATE audit_events SET action = 'tampered'`), {
        companyId: companyA,
        userId: null,
      }),
      /permission denied/,
    );
    await expectDbError(
      t.db.tenant((tx) => tx.execute(sql`DELETE FROM audit_events`), {
        companyId: companyA,
        userId: null,
      }),
      /permission denied/,
    );
  });

  it('keeps the audit log append-only for the system role too', async () => {
    await expectDbError(
      t.db.system((tx) => tx.execute(sql`DELETE FROM audit_events`)),
      /permission denied/,
    );
  });
});
