import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { haversineDistanceKm } from '../../common/utils/geo.util';

@Injectable()
export class MapsIntegrationService {
  private readonly logger = new Logger(MapsIntegrationService.name);

  constructor(private readonly configService: ConfigService) {}

  async geocode(address: string) {
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(
        address,
      )}`;
      const res = await fetch(url, {
        headers: { 'User-Agent': 'RouteDeck-Backend/1.0' },
        signal: AbortSignal.timeout(6000),
      });
      if (res.ok) {
        const items: any[] = await res.json();
        return {
          provider: 'openstreetmap',
          results: items.map((i) => ({
            displayName: i.display_name,
            latitude: parseFloat(i.lat),
            longitude: parseFloat(i.lon),
          })),
        };
      }
    } catch (err) {
      this.logger.warn(`Geocode provider error: ${(err as Error).message}`);
    }
    return { provider: 'openstreetmap', results: [] };
  }

  async reverseGeocode(latitude: number, longitude: number) {
    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${latitude}&lon=${longitude}`;
      const res = await fetch(url, {
        headers: { 'User-Agent': 'RouteDeck-Backend/1.0' },
        signal: AbortSignal.timeout(6000),
      });
      if (res.ok) {
        const item: any = await res.json();
        return {
          provider: 'openstreetmap',
          displayName: item.display_name || null,
          address: item.address || null,
          latitude,
          longitude,
        };
      }
    } catch (err) {
      this.logger.warn(
        `Reverse geocode provider error: ${(err as Error).message}`,
      );
    }
    return {
      provider: 'openstreetmap',
      displayName: null,
      address: null,
      latitude,
      longitude,
    };
  }

  async directions(
    origin: { latitude: number; longitude: number },
    destination: { latitude: number; longitude: number },
    travelMode = 'DRIVING',
  ) {
    const profile =
      travelMode === 'WALKING'
        ? 'foot'
        : travelMode === 'BICYCLING'
          ? 'bike'
          : 'driving';

    try {
      const url = `https://router.project-osrm.org/route/v1/${profile}/${origin.longitude},${origin.latitude};${destination.longitude},${destination.latitude}?overview=full`;
      const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (res.ok) {
        const json: any = await res.json();
        const route = json.routes?.[0];
        if (route) {
          const distanceMeters = Math.round(route.distance);
          const durationSeconds = Math.round(route.duration);
          return {
            distanceMeters,
            durationSeconds,
            distanceText: `${(distanceMeters / 1000).toFixed(1)} km`,
            durationText: `${Math.max(1, Math.round(durationSeconds / 60))} min`,
            polyline: route.geometry || '',
            provider: 'osrm',
          };
        }
      }
    } catch (err) {
      this.logger.warn(`OSRM directions fallback: ${(err as Error).message}`);
    }

    const km = haversineDistanceKm(
      origin.latitude,
      origin.longitude,
      destination.latitude,
      destination.longitude,
    );
    const speedKmh =
      travelMode === 'WALKING' ? 5 : travelMode === 'BICYCLING' ? 15 : 45;
    const distanceMeters = Math.round(km * 1000);
    const durationSeconds = Math.round((km / speedKmh) * 3600);
    return {
      distanceMeters,
      durationSeconds,
      distanceText: `${km.toFixed(1)} km`,
      durationText: `${Math.max(1, Math.round(durationSeconds / 60))} min`,
      polyline: '',
      provider: this.configService.get<string>('maps.provider') || 'haversine-fallback',
    };
  }
}
