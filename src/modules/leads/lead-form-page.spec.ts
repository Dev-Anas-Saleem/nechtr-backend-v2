import {
  cleanPageUrl,
  DEFAULT_FORM_SETTINGS,
  renderLeadFormPage,
  textOn,
} from './lead-form-page.js';

describe('lead form page', () => {
  it('escapes everything a company or a visitor can write', () => {
    const attack = '"><script>alert(1)</script>';
    const html = renderLeadFormPage({
      companyName: attack,
      logoUrl: null,
      settings: {
        ...DEFAULT_FORM_SETTINGS,
        heading: attack,
        intro: attack,
        messageLabel: attack,
        buttonLabel: attack,
        successMessage: attack,
      },
      thankYouUrl: `https://glow.example/${attack}`,
      pageUrl: attack,
      nonce: 'abc',
    });

    expect(html).not.toContain('<script>alert');
    expect(html.match(/<script/g)).toHaveLength(1);
  });

  it('leaves the address out when the company does not ask for it', () => {
    const page = (askAddress: boolean) =>
      renderLeadFormPage({
        companyName: 'Glow',
        logoUrl: null,
        settings: { ...DEFAULT_FORM_SETTINGS, askAddress },
        thankYouUrl: null,
        pageUrl: null,
        nonce: 'abc',
      });

    expect(page(true)).toContain('name="addressLine1"');
    expect(page(false)).not.toContain('name="addressLine1"');
  });

  it('picks button text that reads on the button color', () => {
    expect(textOn('#F6B73C')).toBe('#000000');
    expect(textOn('#ffffff')).toBe('#000000');
    expect(textOn('#1a2b4c')).toBe('#ffffff');
  });

  it('keeps the page address and campaign tags, and nothing private', () => {
    expect(
      cleanPageUrl('https://glow.example/quote?utm_source=google&gclid=x1&token=secret#top'),
    ).toBe('https://glow.example/quote?utm_source=google&gclid=x1');
    expect(cleanPageUrl('https://user:pass@glow.example/')).toBe('https://glow.example/');
    expect(cleanPageUrl('javascript:alert(1)')).toBeNull();
    expect(cleanPageUrl('not a url')).toBeNull();
    expect(cleanPageUrl(undefined)).toBeNull();
    expect(cleanPageUrl(`https://glow.example/?utm_source=${'x'.repeat(3000)}`)).toBe(
      'https://glow.example/',
    );
  });
});
