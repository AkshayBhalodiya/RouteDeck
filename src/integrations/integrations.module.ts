import { Global, Module } from '@nestjs/common';
import { ActivitiesIntegrationService } from './activities/activities-integration.service';
import { AiIntegrationService } from './ai/ai-integration.service';
import { CurrencyIntegrationService } from './currency/currency-integration.service';
import { FlightsIntegrationService } from './flights/flights-integration.service';
import { HotelsIntegrationService } from './hotels/hotels-integration.service';
import { MapsIntegrationService } from './maps/maps-integration.service';
import { PlaceLookupService } from './place-lookup/place-lookup.service';
import { WeatherIntegrationService } from './weather/weather-integration.service';

@Global()
@Module({
  providers: [
    AiIntegrationService,
    MapsIntegrationService,
    WeatherIntegrationService,
    CurrencyIntegrationService,
    FlightsIntegrationService,
    HotelsIntegrationService,
    ActivitiesIntegrationService,
    PlaceLookupService,
  ],
  exports: [
    AiIntegrationService,
    MapsIntegrationService,
    WeatherIntegrationService,
    CurrencyIntegrationService,
    FlightsIntegrationService,
    HotelsIntegrationService,
    ActivitiesIntegrationService,
    PlaceLookupService,
  ],
})
export class IntegrationsModule {}
