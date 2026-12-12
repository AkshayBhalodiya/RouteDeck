import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

@Injectable()
export class WeatherIntegrationService {
  private readonly logger = new Logger(WeatherIntegrationService.name);
  private readonly cache = new Map<string, CacheEntry<any>>();

  async getWeather(latitude: number, longitude: number) {
    const key = `${latitude.toFixed(2)},${longitude.toFixed(2)}`;
    const cached = this.cache.get(key);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }

    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=temperature_2m,relative_humidity_2m,weather_code&daily=temperature_2m_max,temperature_2m_min,weather_code&timezone=auto`;
      const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data: any = await res.json();
      const result = {
        location: `${latitude.toFixed(2)}, ${longitude.toFixed(2)}`,
        temperature: data.current?.temperature_2m ?? null,
        unit: 'CELSIUS',
        conditionCode: data.current?.weather_code ?? null,
        humidity: data.current?.relative_humidity_2m ?? null,
        forecast: (data.daily?.time || []).map((date: string, idx: number) => ({
          date,
          tempMax: data.daily.temperature_2m_max?.[idx] ?? null,
          tempMin: data.daily.temperature_2m_min?.[idx] ?? null,
          conditionCode: data.daily.weather_code?.[idx] ?? null,
        })),
        provider: 'open-meteo',
        lastUpdated: new Date().toISOString(),
      };

      this.cache.set(key, {
        value: result,
        expiresAt: Date.now() + 15 * 60 * 1000,
      });
      return result;
    } catch (err) {
      this.logger.error(`Weather provider error: ${(err as Error).message}`);
      throw new ServiceUnavailableException('Weather provider temporarily unavailable');
    }
  }
}
