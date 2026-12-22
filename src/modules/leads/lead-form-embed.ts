import { escapeHtml } from '../client-links/compose-message.js';

/** The line a contractor pastes into their website, where the form should appear. */
export function embedCode(formUrl: string): string {
  return `<script src="${escapeHtml(formUrl)}/embed.js" async></script>`;
}

/**
 * Puts the form where the script tag is, in an iframe, so the site's styles and the form's can't
 * break each other. The same file for every form: it reads the form's address from its own.
 *
 * When the form is sent it fires `nechtr:lead-sent` on the document (for ad and analytics tags),
 * then opens the source's thank-you page if there is one.
 */
export const EMBED_SCRIPT = `(function () {
  var script = document.currentScript;

  if (!script) {
    return;
  }

  var formUrl = script.src.replace(/\\/embed\\.js([?#].*)?$/, '');
  var origin = new URL(formUrl).origin;
  var frame = document.createElement('iframe');

  frame.src = formUrl + '?page=' + encodeURIComponent(location.href.split('#')[0].slice(0, 2000));
  frame.title = script.getAttribute('data-title') || 'Request a quote';
  frame.style.cssText = 'display:block;width:100%;height:760px;border:0';

  window.addEventListener('message', function (event) {
    var data = event.data;

    if (event.origin !== origin || event.source !== frame.contentWindow) {
      return;
    }

    if (!data || data.from !== 'nechtr-lead-form') {
      return;
    }

    if (data.type === 'height' && data.height > 0) {
      frame.style.height = Math.ceil(data.height) + 'px';
    }

    if (data.type === 'sent') {
      document.dispatchEvent(new CustomEvent('nechtr:lead-sent'));

      if (/^https:\\/\\//.test(data.thankYouUrl || '')) {
        location.assign(data.thankYouUrl);
      }
    }
  });

  if (script.parentNode && script.parentNode !== document.head) {
    script.parentNode.insertBefore(frame, script.nextSibling);
  } else if (document.body) {
    document.body.appendChild(frame);
  } else {
    document.addEventListener('DOMContentLoaded', function () {
      document.body.appendChild(frame);
    });
  }
})();
`;
