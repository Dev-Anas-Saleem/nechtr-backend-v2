import type { LeadFormSettings, LeadFormTheme } from '../../database/schema/index.js';
import { escapeHtml } from '../client-links/compose-message.js';

export type EffectiveFormSettings = Required<LeadFormSettings>;

/** What a form looks like before anyone changes it. */
export const DEFAULT_FORM_SETTINGS: EffectiveFormSettings = {
  heading: 'Request a quote',
  intro: null,
  messageLabel: 'What would you like to light up?',
  buttonLabel: 'Send request',
  successMessage: 'Thank you! We got your request and will be in touch soon.',
  accentColor: '#F6B73C',
  theme: 'light',
  askAddress: true,
};

const COLORS: Record<LeadFormTheme, Record<string, string>> = {
  light: { bg: '#ffffff', text: '#1f1f24', muted: '#5f5f6b', line: '#8a8a96', error: '#b42318' },
  dark: { bg: '#111829', text: '#f3f4f8', muted: '#a9b0c2', line: '#6b7590', error: '#ffb4a9' },
};

export interface LeadFormPageInput {
  companyName: string;
  logoUrl: string | null;
  settings: EffectiveFormSettings;
  thankYouUrl: string | null;
  /** Page of the contractor's site the form is embedded in, from the embed script. */
  pageUrl: string | null;
  /** Allows this page's own inline style and script, and nothing else (Content-Security-Policy). */
  nonce: string;
}

/** The form as a whole page: shown in the embed's iframe, or opened from a link or QR code. */
export function renderLeadFormPage(input: LeadFormPageInput): string {
  const { settings, nonce } = input;
  const company = escapeHtml(input.companyName);
  const address = settings.askAddress
    ? `${field('addressLine1', 'Street address', 'autocomplete="address-line1" maxlength="200"')}
<div class="row">
${field('city', 'City', 'autocomplete="address-level2" maxlength="100"')}
${field('region', 'State', 'autocomplete="address-level1" maxlength="100"')}
${field('postalCode', 'ZIP code', 'autocomplete="postal-code" maxlength="20"')}
</div>`
    : '';
  const body = `<main>
${input.logoUrl ? `<img class="logo" src="${escapeHtml(input.logoUrl)}" alt="${company}">` : `<p class="company">${company}</p>`}
<form method="post" data-thank-you="${escapeHtml(input.thankYouUrl ?? '')}">
<h1>${escapeHtml(settings.heading)}</h1>
${settings.intro ? `<p class="intro">${escapeHtml(settings.intro)}</p>` : ''}
${field('name', 'Name', 'autocomplete="name" maxlength="200" required')}
<div class="row">
${field('phone', 'Phone', 'type="tel" autocomplete="tel" maxlength="50"')}
${field('email', 'Email', 'type="email" autocomplete="email" maxlength="320"')}
</div>
<p class="hint">Leave a phone number, an email address, or both.</p>
${address}
<label for="message">${escapeHtml(settings.messageLabel)}</label>
<textarea id="message" name="message" rows="4" maxlength="5000"></textarea>
<div class="trap" aria-hidden="true"><input name="_gotcha" tabindex="-1" autocomplete="off"></div>
<input type="hidden" name="pageUrl" value="${escapeHtml(input.pageUrl ?? '')}">
<p class="error" role="alert" hidden></p>
<button>${escapeHtml(settings.buttonLabel)}</button>
<p class="hint">${company} will use these details to contact you about your request.</p>
</form>
<p class="done" role="status" tabindex="-1" hidden>${escapeHtml(settings.successMessage)}</p>
</main>
<script nonce="${nonce}">${PAGE_SCRIPT}</script>`;

  return shell(`${settings.heading} | ${input.companyName}`, body, settings, nonce);
}

/** A page with one sentence on it: thanks, a problem to fix, or a form that is turned off. */
export function renderMessagePage(
  title: string,
  words: string,
  nonce: string,
  settings: EffectiveFormSettings = DEFAULT_FORM_SETTINGS,
): string {
  return shell(title, `<main><p class="done">${escapeHtml(words)}</p></main>`, settings, nonce);
}

/** Black or white, whichever reads better on the button color (WCAG relative luminance). */
export function textOn(hex: string): '#000000' | '#ffffff' {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const channel = parseInt(hex.slice(at, at + 2), 16) / 255;

    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;

  return (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) ? '#000000' : '#ffffff';
}

const CAMPAIGN_PARAM = /^(utm_\w+|gclid|gbraid|wbraid|fbclid|msclkid)$/;

/**
 * The page a lead came from: address and ad campaign tags only, since other query parameters can
 * hold private things. Anything that is not a web address is dropped; it never fails the lead.
 */
export function cleanPageUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !URL.canParse(value)) {
    return null;
  }

  const url = new URL(value);

  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return null;
  }

  const clean = new URL(url.pathname, url.origin);

  for (const [key, param] of url.searchParams) {
    if (CAMPAIGN_PARAM.test(key)) {
      clean.searchParams.append(key, param);
    }
  }

  return [clean.href, clean.origin + clean.pathname].find((href) => href.length <= 2000) ?? null;
}

function field(name: string, label: string, attributes: string): string {
  return `<div><label for="${name}">${label}</label><input id="${name}" name="${name}" ${attributes}></div>`;
}

function shell(title: string, body: string, settings: EffectiveFormSettings, nonce: string) {
  const color = COLORS[settings.theme];

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<style nonce="${nonce}">
*{box-sizing:border-box}
[hidden]{display:none!important}
html{color-scheme:${settings.theme}}
body{margin:0;background:${color.bg};color:${color.text};font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
main{max-width:560px;margin:0 auto;padding:24px 20px}
h1{font-size:24px;line-height:1.25;margin:0 0 8px}
.logo{display:block;max-width:200px;max-height:64px;margin:0 0 20px}
.company{margin:0 0 12px;font-weight:600}
.intro{margin:0 0 8px;white-space:pre-line}
label{display:block;margin:14px 0 4px;font-weight:600;font-size:14px}
input,textarea{display:block;width:100%;padding:10px 12px;border:1px solid ${color.line};border-radius:8px;background:transparent;color:inherit;font:inherit}
textarea{resize:vertical}
input:focus-visible,textarea:focus-visible,button:focus-visible{outline:3px solid ${settings.accentColor};outline-offset:2px}
.row{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(130px,100%),1fr));gap:0 12px}
.hint{margin:8px 0 0;color:${color.muted};font-size:13px}
.trap{position:absolute;left:-9999px;height:0;overflow:hidden}
.error{margin:16px 0 0;color:${color.error};font-weight:600}
button{width:100%;margin:20px 0 4px;padding:13px 20px;border:0;border-radius:8px;background:${settings.accentColor};color:${textOn(settings.accentColor)};font:inherit;font-weight:700;cursor:pointer}
button:disabled{opacity:.6;cursor:default}
.done{margin:24px 0;font-size:18px;outline:none;white-space:pre-line}
</style></head>
<body>
${body}
</body></html>`;
}

/**
 * Sends the form without leaving the page, and tells the embedding page (embed.js) the form's
 * height and when it was sent. Without JavaScript the form still posts the ordinary way.
 */
const PAGE_SCRIPT = `
(function () {
  var form = document.querySelector('form');
  var button = form.querySelector('button');
  var error = document.querySelector('.error');
  var done = document.querySelector('.done');
  var main = document.querySelector('main');
  var embedded = window.parent !== window;

  function tell(type, data) {
    if (embedded) {
      window.parent.postMessage(Object.assign({ from: 'nechtr-lead-form', type: type }, data), '*');
    }
  }

  function fail(words) {
    error.textContent = words;
    error.hidden = false;
    button.disabled = false;
  }

  if (window.ResizeObserver) {
    new ResizeObserver(function () {
      tell('height', { height: Math.ceil(main.getBoundingClientRect().height) });
    }).observe(main);
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    error.hidden = true;

    if (!form.elements.phone.value.trim() && !form.elements.email.value.trim()) {
      fail('Leave an email address or a phone number so we can reach you.');
      form.elements.phone.focus();
      return;
    }

    button.disabled = true;

    fetch(location.pathname, {
      method: 'POST',
      headers: { Accept: 'application/json' },
      body: new URLSearchParams(new FormData(form))
    })
      .then(function (res) {
        if (res.ok) {
          var next = form.dataset.thankYou;

          tell('sent', { thankYouUrl: next || null });

          if (next && !embedded) {
            location.assign(next);
            return;
          }

          form.hidden = true;
          done.hidden = false;
          done.focus();
          return;
        }

        return res.json().then(function (problem) {
          var fields = (problem.errors || []).map(function (item) { return item.field; });

          if (fields.indexOf('email') >= 0) {
            fail('That email address does not look right. Please check it.');
          } else if (problem.code === 'rate_limited') {
            fail('Too many requests right now. Please try again in a minute.');
          } else if (problem.code === 'lead_form_not_found') {
            fail('This form is no longer in use. Please contact us another way.');
          } else {
            fail('Please check your answers and try again.');
          }
        });
      })
      .catch(function () {
        fail('Your request was not sent. Please check your connection and try again.');
      });
  });
})();
`;
