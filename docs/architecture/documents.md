# Documents (branded PDFs)

Contractors send homeowners PDFs: today a design summary, from phase 5 proposals and their signed
copies, then invoices, lighting plans and handover packs. They all go through one path.

```
POST /v1/projects/{id}/documents {kind}      ─┬─ INSERT documents (status=pending, storage_key)
                                              └─ enqueue document.render (same transaction)  → 202
worker: DocumentRenderHandler
          DocumentContentBuilder gathers the data through other modules' services
          template (pdf-lib) → PDF bytes → S3 at companies/<c>/documents/<id>.pdf
          UPDATE documents SET status=ready, sha256, page_count, byte_size
          audit document.rendered, publish domain event document.ready
GET /v1/documents/{id}                         → status, and a short-lived download link when ready
```

- **PDFs are made with pdf-lib** and the standard PDF fonts: pure JavaScript, no headless browser,
  so the worker image stays small and a render takes well under a second. Characters the standard
  fonts can't draw are replaced with `?`; embedding a Unicode font is the fix if that matters.
- **A ready document never changes.** A new version is a new row. The SHA-256 of the stored bytes
  is kept, which is what e-signature (phase 5) records as "the exact document signed".
- **Branding** comes from company settings: logo (PNG or JPEG), contact details, warranty terms,
  and `branding.primaryColor` as the accent colour.
- **Status**: `pending` until the job succeeds; a failed or cancelled job shows as `failed` with the
  job's error.

## Adding a template

`DocumentRenderHandler` hands each document to the provider marked `@DocumentTemplateFor(kind)`,
so the module that owns the data renders its own PDF (proposals do: `proposal.document.ts`,
`signed-proposal.document.ts`) and the documents module never reads its tables.

1. Add the kind to `DOCUMENT_KINDS` in `src/database/schema/documents.ts` and widen the check
   constraint in a migration.
2. In the owning module, write the layout with `PdfWriter` and a worker provider that implements
   `DocumentTemplate` and is marked `@DocumentTemplateFor('<kind>')`. Register it in that module's
   worker module.
3. Create the document with `DocumentsService.createInTx(tx, {...})` in the transaction that
   needs it.
