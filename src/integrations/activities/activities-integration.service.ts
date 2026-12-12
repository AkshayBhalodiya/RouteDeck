import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class ActivitiesIntegrationService {
  constructor(private readonly configService: ConfigService) {}

  async searchActivities(query: Record<string, any>) {
    const provider =
      this.configService.get<string>('activities.provider') || 'amadeus';
    const apiKey = this.configService.get<string>('activities.apiKey');
    const apiSecret = this.configService.get<string>('activities.apiSecret');

    if (!apiKey || !apiSecret) {
      return {
        provider,
        providerConfigured: false,
        activities: [] as any[],
      };
    }

    return {
      provider,
      providerConfigured: true,
      activities: [] as any[],
      query,
    };
  }
}
