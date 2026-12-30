import * as fs from 'fs';
import * as path from 'path';

/** Date shown as "Last updated" on the legal pages. Change it whenever their text changes. */
export const LEGAL_PAGES_UPDATED = '30 December 2026';

/**
 * Public pages Google Play asks for (privacy policy, web account deletion) plus the terms.
 * Several paths per page, so links people already guess or printed keep working.
 */
export const LEGAL_PAGE_ROUTES: Record<string, string[]> = {
  'privacy.html': ['/privacy', '/privacy-policy'],
  'terms.html': ['/terms', '/terms-of-service', '/terms-and-conditions'],
  'delete-account.html': ['/delete-account', '/account-deletion'],
};

/** Public contact address shown on the pages. LEGAL_CONTACT_EMAIL overrides it. */
export const DEFAULT_CONTACT_EMAIL = 'routedeck01@gmail.com';

const EMAIL_RE = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/;

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string,
  );
}

/** Contact line for the pages: a mailto link, or a placeholder if the address is not valid. */
export function contactHtml(email: string | undefined): string {
  const value = (email || '').trim();
  if (!EMAIL_RE.test(value)) {
    return '<strong>[contact email to be added]</strong>';
  }
  const safe = escapeHtml(value);
  return `<a href="mailto:${safe}">${safe}</a>`;
}

export function renderLegalPage(template: string, contactEmail: string | undefined): string {
  return template
    .split('{{CONTACT}}')
    .join(contactHtml(contactEmail))
    .split('{{UPDATED}}')
    .join(LEGAL_PAGES_UPDATED);
}

export function resolveLegalDir(): string {
  const candidates = [
    path.join(process.cwd(), 'public', 'legal'),
    path.join(__dirname, '..', '..', '..', 'public', 'legal'),
    path.join(__dirname, '..', '..', 'public', 'legal'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'privacy.html'))) {
      return dir;
    }
  }
  return candidates[0];
}

/** Registers the legal pages and their assets on the Express instance, outside the api/v1 prefix. */
export function registerLegalPages(httpAdapter: any, legalDir = resolveLegalDir()) {
  const cache = new Map<string, string>();
  const load = (file: string) => {
    let html = cache.get(file);
    if (html === undefined) {
      html = renderLegalPage(
        fs.readFileSync(path.join(legalDir, file), 'utf8'),
        process.env.LEGAL_CONTACT_EMAIL?.trim() || DEFAULT_CONTACT_EMAIL,
      );
      cache.set(file, html);
    }
    return html;
  };

  for (const [file, routes] of Object.entries(LEGAL_PAGE_ROUTES)) {
    httpAdapter.get(routes, (_req: any, res: any) => {
      try {
        res.set('Cache-Control', 'public, max-age=300');
        res.type('html').send(load(file));
      } catch {
        res.status(500).type('text').send('Page unavailable');
      }
    });
  }
  httpAdapter.get('/legal/legal.css', (_req: any, res: any) => {
    res.sendFile(path.join(legalDir, 'legal.css'));
  });
  httpAdapter.get('/legal/delete-account.js', (_req: any, res: any) => {
    res.sendFile(path.join(legalDir, 'delete-account.js'));
  });
}
