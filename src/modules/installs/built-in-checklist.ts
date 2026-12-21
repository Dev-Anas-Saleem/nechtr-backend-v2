import type { ChecklistTemplateItem } from '../../database/schema/index.js';

/**
 * Nechtr's starting checklist for a low-voltage landscape lighting install, used until a company
 * writes its own. Placeholder wording until Matthew's install standard replaces it.
 */
export const BUILT_IN_CHECKLIST: { name: string; items: ChecklistTemplateItem[] } = {
  name: 'Standard install',
  items: [
    { section: 'Before you dig', title: 'Call 811 and wait for the utility marks', required: true },
    {
      section: 'Before you dig',
      title: 'Walk the plan with the client: fixtures and transformer',
      required: false,
    },
    { section: 'Before you dig', title: 'Before photos of every area', required: true },
    {
      section: 'Install',
      title: 'Mount the transformer on a GFCI outlet with an in-use cover',
      required: true,
    },
    { section: 'Install', title: 'Bury cable at least 6 inches deep', required: false },
    {
      section: 'Install',
      title: 'Waterproof every connection (direct-burial connectors)',
      required: true,
    },
    {
      section: 'Install',
      title: 'Set fixtures to the plan; note any change as as-built',
      required: false,
    },
    {
      section: 'Test',
      title: 'Measure the voltage at the last fixture of each run',
      required: true,
    },
    { section: 'Test', title: 'Set the timer or photocell', required: true },
    {
      section: 'Before you leave',
      title: 'Clean up: wire ends, packaging, mulch and sod put back',
      required: true,
    },
    { section: 'Before you leave', title: 'After photos of every area', required: true },
  ],
};
