import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class FlightsIntegrationService {
  constructor(private readonly configService: ConfigService) {}

  async searchFlights(query: Record<string, any>) {
    const provider = this.configService.get<string>('flights.provider') || 'amadeus';
    const apiKey = this.configService.get<string>('flights.apiKey');
    const apiSecret = this.configService.get<string>('flights.apiSecret');

    if (!apiKey || !apiSecret) {
      return {
        provider,
        providerConfigured: false,
        offers: [] as any[],
      };
    }

    // Amadeus OAuth2 + Flight Offers Search v2 integration point
    const tokenRes = await fetch(
      'https://test.api.amadeus.com/v1/security/oauth2/token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: apiKey,
          client_secret: apiSecret,
        }),
        signal: AbortSignal.timeout(8000),
      },
    );

    if (!tokenRes.ok) {
      throw new Error('Failed to authenticate with flight provider');
    }
    const tokenData: any = await tokenRes.json();

    const params = new URLSearchParams({
      originLocationCode: query.origin,
      destinationLocationCode: query.destination,
      departureDate: query.departureDate,
      adults: String(query.adults || 1),
      currencyCode: query.currency || 'USD',
      max: '10',
    });
    if (query.returnDate) params.set('returnDate', query.returnDate);

    const searchRes = await fetch(
      `https://test.api.amadeus.com/v2/shopping/flight-offers?${params.toString()}`,
      {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
        signal: AbortSignal.timeout(10000),
      },
    );
    if (!searchRes.ok) {
      throw new Error('Flight provider search failed');
    }
    const searchJson: any = await searchRes.json();
    const offers = (searchJson.data || []).map((offer: any) => ({
      id: offer.id,
      airline: offer.validatingAirlineCodes?.[0] || 'Unknown',
      origin: query.origin,
      destination: query.destination,
      departureTime:
        offer.itineraries?.[0]?.segments?.[0]?.departure?.at || null,
      arrivalTime:
        offer.itineraries?.[0]?.segments?.slice(-1)?.[0]?.arrival?.at || null,
      price: {
        amount: parseFloat(offer.price?.total || '0'),
        currency: offer.price?.currency || query.currency || 'USD',
      },
      bookingUrl: null,
    }));

    return { provider, providerConfigured: true, offers };
  }
}
