import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { MongooseModule } from '@nestjs/mongoose';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { GlobalExceptionFilter } from './common/filters/http-exception.filter';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { ResponseInterceptor } from './common/interceptors/response.interceptor';
import configuration from './config/configuration';
import { DatabaseModule } from './database/database.module';
import { IntegrationsModule } from './integrations/integrations.module';
import { ActivitiesModule } from './modules/activities/activities.module';
import { AdminModule } from './modules/admin/admin.module';
import { AiPlannerModule } from './modules/ai-planner/ai-planner.module';
import { PlannerModule } from './modules/planner/planner.module';
import { AuthModule } from './modules/auth/auth.module';
import { BudgetModule } from './modules/budget/budget.module';
import { CurrencyModule } from './modules/currency/currency.module';
import { DestinationsModule } from './modules/destinations/destinations.module';
import { FeedbackModule } from './modules/feedback/feedback.module';
import { FlightsModule } from './modules/flights/flights.module';
import { HealthModule } from './modules/health/health.module';
import { HotelsModule } from './modules/hotels/hotels.module';
import { ItineraryModule } from './modules/itinerary/itinerary.module';
import { MapsModule } from './modules/maps/maps.module';
import { MasterDataModule } from './modules/master-data/master-data.module';
import { MediaModule } from './modules/media/media.module';
import { MetaModule } from './modules/meta/meta.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { PlacesModule } from './modules/places/places.module';
import { PreferencesModule } from './modules/preferences/preferences.module';
import { SavedItemsModule } from './modules/saved-items/saved-items.module';
import { SearchModule } from './modules/search/search.module';
import { TripMembersModule } from './modules/trip-members/trip-members.module';
import { TripNotesModule } from './modules/trip-notes/trip-notes.module';
import { TripsModule } from './modules/trips/trips.module';
import { UsersModule } from './modules/users/users.module';
import { WeatherModule } from './modules/weather/weather.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
    }),
    MongooseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        uri: configService.get<string>('mongo.uri'),
        dbName: configService.get<string>('mongo.dbName') || 'routedeck',
      }),
    }),
    ScheduleModule.forRoot(),
    ThrottlerModule.forRoot([
      {
        ttl: 60_000,
        limit: 120,
      },
    ]),
    DatabaseModule,
    MasterDataModule,
    IntegrationsModule,
    NotificationsModule,
    HealthModule,
    AuthModule,
    UsersModule,
    PreferencesModule,
    DestinationsModule,
    PlacesModule,
    FeedbackModule,
    MetaModule,
    MediaModule,
    SearchModule,
    SavedItemsModule,
    TripMembersModule,
    TripsModule,
    ItineraryModule,
    TripNotesModule,
    BudgetModule,
    AiPlannerModule,
    PlannerModule,
    MapsModule,
    WeatherModule,
    CurrencyModule,
    FlightsModule,
    HotelsModule,
    ActivitiesModule,
    AdminModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: ResponseInterceptor,
    },
    {
      provide: APP_FILTER,
      useClass: GlobalExceptionFilter,
    },
  ],
})
export class AppModule {}
