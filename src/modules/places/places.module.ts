import { Module } from '@nestjs/common';
import { PlaceReportsService } from './place-reports.service';
import { AdminPlaceReportsController, PlacesController } from './places.controller';
import { PlacesService } from './places.service';

@Module({
  controllers: [PlacesController, AdminPlaceReportsController],
  providers: [PlacesService, PlaceReportsService],
  exports: [PlacesService],
})
export class PlacesModule {}
