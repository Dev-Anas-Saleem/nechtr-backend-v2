import { escapeHtml } from '../client-links/compose-message.js';
import type { AccountDeletionPreviewDto, DeletionCompanyDto } from './accounts.dto.js';

/** Form field that holds the choice for one company: `close` or `transfer:<user id>`. */
export const DECISION_FIELD = 'company.';

/** Where anyone can read how deletion works and ask for it, without the app (Google Play). */
export function renderStartPage(input: {
  deleted: readonly string[];
  kept: readonly string[];
  supportEmail: string;
  nonce: string;
}): string {
  return shell(
    'Delete your Nechtr account',
    `<h1>Delete your Nechtr account</h1>
<h2>In the Nechtr app</h2>
<p>Open Settings, then Account, then Delete account.</p>
<h2>Without the app</h2>
<p>Enter the email address you sign in with. We’ll send you a link to confirm.</p>
<form method="post">
<label for="email">Email address</label>
<input id="email" name="email" type="email" autocomplete="email" maxlength="320" required>
<button>Send me the link</button>
</form>
${consequences(input.deleted, input.kept)}
${help(input.supportEmail, 'You sign in with a phone number, or can’t get into your email?')}`,
    input.nonce,
  );
}

/** What the emailed link opens: exactly what will happen, a choice per company, and the button. */
export function renderConfirmPage(input: {
  preview: AccountDeletionPreviewDto;
  problem: string | null;
  nonce: string;
}): string {
  const { preview } = input;
  const leaving = preview.companies.filter((company) => !company.decisionRequired);

  return shell(
    'Delete your Nechtr account?',
    `<h1>Delete your Nechtr account?</h1>
<p>This deletes the account ${preview.email ? `<strong>${escapeHtml(preview.email)}</strong>` : 'you asked about'} now. It can’t be undone.</p>
${input.problem ? `<p class="error" role="alert">${escapeHtml(input.problem)}</p>` : ''}
<form method="post">
${preview.companies
  .filter((company) => company.decisionRequired)
  .map(decision)
  .join('\n')}
${leaving.length > 0 ? `<p>You will leave ${escapeHtml(leaving.map((company) => company.companyName).join(', '))}.</p>` : ''}
${consequences(preview.deleted, preview.kept)}
<button class="danger">Delete my account</button>
</form>
${help(preview.supportEmail, 'Questions?')}`,
    input.nonce,
  );
}

export function renderNotePage(title: string, words: string, nonce: string): string {
  return shell(title, `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(words)}</p>`, nonce);
}

function decision(company: DeletionCompanyDto): string {
  const name = escapeHtml(company.companyName);
  const field = `${DECISION_FIELD}${company.companyId}`;
  const option = (value: string, words: string) =>
    `<label class="choice"><input type="radio" name="${field}" value="${value}" required> <span>${words}</span></label>`;

  return `<fieldset><legend>You are the only owner of ${name}</legend>
${company.possibleOwners
  .map((member) =>
    option(
      `transfer:${member.userId}`,
      `Make ${escapeHtml(member.displayName ?? member.email ?? 'a team member')} the owner`,
    ),
  )
  .join('\n')}
${option('close', `Close ${name} and erase its data${company.hasPaidSubscription ? '. Its Nechtr subscription ends now, without a refund' : ''}`)}
</fieldset>`;
}

function consequences(deleted: readonly string[], kept: readonly string[]): string {
  const list = (items: readonly string[]) =>
    `<ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`;

  return `<h2>What is deleted</h2>${list(deleted)}<h2>What is kept</h2>${list(kept)}`;
}

function help(supportEmail: string, lead: string): string {
  const address = escapeHtml(supportEmail);

  return `<p class="hint">${lead} Write to <a href="mailto:${address}">${address}</a>.</p>`;
}

function shell(title: string, body: string, nonce: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style nonce="${nonce}">
*{box-sizing:border-box}
html{color-scheme:light}
body{margin:0;background:#fff;color:#1f1f24;font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
main{max-width:600px;margin:0 auto;padding:32px 20px 48px}
h1{font-size:28px;line-height:1.2;margin:0 0 12px}
h2{font-size:18px;margin:28px 0 6px}
p{margin:0 0 12px}
ul{margin:0;padding-left:20px}
li{margin:0 0 8px}
a{color:inherit}
label{display:block;margin:14px 0 4px;font-weight:600}
input[type=email]{display:block;width:100%;padding:10px 12px;border:1px solid #8a8a96;border-radius:8px;font:inherit}
fieldset{margin:20px 0;padding:12px 16px 16px;border:1px solid #8a8a96;border-radius:8px}
legend{padding:0 6px;font-weight:700}
.choice{display:flex;gap:10px;align-items:baseline;font-weight:400;margin:8px 0}
button{width:100%;margin:20px 0 4px;padding:13px 20px;border:0;border-radius:8px;background:#1f1f24;color:#fff;font:inherit;font-weight:700;cursor:pointer}
.danger{background:#b42318}
input:focus-visible,button:focus-visible,a:focus-visible{outline:3px solid #f6b73c;outline-offset:2px}
.hint{margin-top:28px;color:#5f5f6b}
.error{color:#b42318;font-weight:600}
</style></head>
<body><main>
<p><strong>Nechtr</strong></p>
${body}
</main></body></html>`;
}
