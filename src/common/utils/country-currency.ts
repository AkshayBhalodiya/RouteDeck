/**
 * Local currency of a country (ISO 3166-1 alpha-2 → ISO 4217), for destinations the
 * app adds by itself. Countries not listed fall back to USD; admin can correct it.
 */
const COUNTRY_CURRENCY: Record<string, string> = {
  IN: 'INR', NP: 'NPR', BT: 'BTN', LK: 'LKR', BD: 'BDT', PK: 'PKR', MV: 'MVR', AF: 'AFN',
  AE: 'AED', SA: 'SAR', QA: 'QAR', OM: 'OMR', KW: 'KWD', BH: 'BHD', JO: 'JOD', IL: 'ILS',
  TR: 'TRY', EG: 'EGP', MA: 'MAD', TN: 'TND', IR: 'IRR', IQ: 'IQD', LB: 'LBP',
  CN: 'CNY', HK: 'HKD', MO: 'MOP', TW: 'TWD', JP: 'JPY', KR: 'KRW', MN: 'MNT',
  TH: 'THB', VN: 'VND', KH: 'KHR', LA: 'LAK', MM: 'MMK', MY: 'MYR', SG: 'SGD',
  ID: 'IDR', PH: 'PHP', BN: 'BND', TL: 'USD',
  AU: 'AUD', NZ: 'NZD', FJ: 'FJD', PG: 'PGK',
  KZ: 'KZT', UZ: 'UZS', KG: 'KGS', TJ: 'TJS', TM: 'TMT', AZ: 'AZN', GE: 'GEL', AM: 'AMD',
  GB: 'GBP', IE: 'EUR', FR: 'EUR', DE: 'EUR', IT: 'EUR', ES: 'EUR', PT: 'EUR', NL: 'EUR',
  BE: 'EUR', LU: 'EUR', AT: 'EUR', FI: 'EUR', GR: 'EUR', CY: 'EUR', MT: 'EUR', SI: 'EUR',
  SK: 'EUR', EE: 'EUR', LV: 'EUR', LT: 'EUR', HR: 'EUR', MC: 'EUR', SM: 'EUR', VA: 'EUR',
  AD: 'EUR', ME: 'EUR', XK: 'EUR',
  CH: 'CHF', LI: 'CHF', NO: 'NOK', SE: 'SEK', DK: 'DKK', IS: 'ISK', PL: 'PLN', CZ: 'CZK',
  HU: 'HUF', RO: 'RON', BG: 'BGN', RS: 'RSD', BA: 'BAM', MK: 'MKD', AL: 'ALL', MD: 'MDL',
  UA: 'UAH', BY: 'BYN', RU: 'RUB',
  US: 'USD', CA: 'CAD', MX: 'MXN', GT: 'GTQ', CR: 'CRC', PA: 'PAB', CU: 'CUP', DO: 'DOP',
  JM: 'JMD', BS: 'BSD', BB: 'BBD', TT: 'TTD', PR: 'USD', EC: 'USD', SV: 'USD',
  BR: 'BRL', AR: 'ARS', CL: 'CLP', CO: 'COP', PE: 'PEN', BO: 'BOB', PY: 'PYG', UY: 'UYU',
  VE: 'VES',
  ZA: 'ZAR', KE: 'KES', TZ: 'TZS', UG: 'UGX', RW: 'RWF', ET: 'ETB', NG: 'NGN', GH: 'GHS',
  SN: 'XOF', CI: 'XOF', CM: 'XAF', NA: 'NAD', BW: 'BWP', ZM: 'ZMW', ZW: 'USD', MZ: 'MZN',
  MG: 'MGA', MU: 'MUR', SC: 'SCR', DZ: 'DZD',
};

export function currencyForCountry(countryCode: string | null | undefined): string {
  return COUNTRY_CURRENCY[String(countryCode || '').toUpperCase()] || 'USD';
}

export function hasKnownCurrency(countryCode: string | null | undefined): boolean {
  return !!COUNTRY_CURRENCY[String(countryCode || '').toUpperCase()];
}
