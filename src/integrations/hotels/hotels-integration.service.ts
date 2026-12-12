import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class HotelsIntegrationService {
  constructor(private readonly configService: ConfigService) {}

  async searchHotels(query: Record<string, any>) {
    const provider = this.configService.get<string>('hotels.provider') || 'amadeus';
    const apiKey = this.configService.get<string>('hotels.apiKey');
    const apiSecret = this.configService.get<string>('hotels.apiSecret');

    if (!apiKey || !apiSecret) {
      return {
        provider,
        providerConfigured: false,
        hotels: [] as any[],
      };
    }

    return {
      provider,
      providerConfigured: true,
      hotels: [] as any[],
      query,
    };
  }
}
