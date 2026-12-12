import { Global, Module } from '@nestjs/common';
import { TripAccessService } from './trip-access.service';
import { TripsController } from './trips.controller';
import { TripsService } from './trips.service';

@Global()
@Module({
  controllers: [TripsController],
  providers: [TripsService, TripAccessService],
  exports: [TripsService, TripAccessService],
})
export class TripsModule {}
