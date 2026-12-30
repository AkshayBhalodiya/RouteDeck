import * as fs from 'fs';
import * as path from 'path';
import {
  contactHtml,
  DEFAULT_CONTACT_EMAIL,
  LEGAL_PAGE_ROUTES,
  LEGAL_PAGES_UPDATED,
  renderLegalPage,
} from './legal-pages';

const legalDir = path.join(__dirname, '..', '..', '..', 'public', 'legal');

describe('legal pages', () => {
  it('shows a placeholder until a valid contact email is set', () => {
    expect(contactHtml(undefined)).toContain('[contact email to be added]');
    expect(contactHtml('not an email')).toContain('[contact email to be added]');
    expect(contactHtml('<script>@x.com')).toContain('[contact email to be added]');
  });

  it('defaults to the RouteDeck contact address', () => {
    expect(DEFAULT_CONTACT_EMAIL).toBe('routedeck01@gmail.com');
  });

  it('links a valid contact email', () => {
    expect(contactHtml(' help@routedeck.app ')).toBe(
      '<a href="mailto:help@routedeck.app">help@routedeck.app</a>',
    );
  });

  it('fills every placeholder in every page', () => {
    for (const file of Object.keys(LEGAL_PAGE_ROUTES)) {
      const html = renderLegalPage(
        fs.readFileSync(path.join(legalDir, file), 'utf8'),
        'help@routedeck.app',
      );
      expect(html).not.toMatch(/\{\{\w+\}\}/);
      expect(html).toContain(LEGAL_PAGES_UPDATED);
      expect(html).toContain('mailto:help@routedeck.app');
      expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    }
  });

  it('serves the paths Google Play reviewers try', () => {
    const all = Object.values(LEGAL_PAGE_ROUTES).flat();
    for (const p of ['/privacy', '/privacy-policy', '/terms', '/delete-account', '/account-deletion']) {
      expect(all).toContain(p);
    }
  });
});
