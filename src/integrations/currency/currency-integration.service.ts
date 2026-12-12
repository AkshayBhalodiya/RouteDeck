import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const SUPPORTED_CURRENCIES = [
  'USD',
  'INR',
  'EUR',
  'GBP',
  'JPY',
  'AED',
  'THB',
  'AUD',
  'CAD',
  'SGD',
  'CHF',
];

@Injectable()
export class CurrencyIntegrationService {
  private readonly logger = new Logger(CurrencyIntegrationService.name);
  private readonly cache = new Map<string, CacheEntry<any>>();

  getSupportedCurrencies() {
    return SUPPORTED_CURRENCIES;
  }

  async getRates(base = 'USD') {
    const baseUpper = base.toUpperCase();
    const cached = this.cache.get(`rates:${baseUpper}`);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }

    try {
      const url = `https://api.frankfurter.app/latest?from=${encodeURIComponent(
        baseUpper,
      )}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data: any = await res.json();
      const result = {
        base: data.base || baseUpper,
        rates: data.rates || {},
        rateTimestamp: data.date
          ? new Date(data.date).toISOString()
          : new Date().toISOString(),
        provider: 'frankfurter',
      };

      this.cache.set(`rates:${baseUpper}`, {
        value: result,
        expiresAt: Date.now() + 60 * 60 * 1000,
      });
      return result;
    } catch (err) {
      this.logger.error(`Currency provider error: ${(err as Error).message}`);
      throw new ServiceUnavailableException(
        'Currency exchange-rate provider temporarily unavailable',
      );
    }
  }

  async convert(amount: number, from: string, to: string) {
    const fromUpper = from.toUpperCase();
    const toUpper = to.toUpperCase();
    if (fromUpper === toUpper) {
      return {
        amount,
        fromCurrency: fromUpper,
        toCurrency: toUpper,
        exchangeRate: 1,
        convertedAmount: amount,
        rateTimestamp: new Date().toISOString(),
        provider: 'identity',
      };
    }

    const ratesData = await this.getRates(fromUpper);
    const rate = ratesData.rates[toUpper];
    if (!rate) {
      throw new ServiceUnavailableException(
        `Exchange rate not available for ${fromUpper} -> ${toUpper}`,
      );
    }

    return {
      amount,
      fromCurrency: fromUpper,
      toCurrency: toUpper,
      exchangeRate: rate,
      convertedAmount: Number((amount * rate).toFixed(2)),
      rateTimestamp: ratesData.rateTimestamp,
      provider: ratesData.provider,
    };
  }
}
