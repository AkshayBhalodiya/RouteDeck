import { Module } from '@nestjs/common';
import { AuditService } from '../admin/audit.service';
import { PlaceReportsService } from './place-reports.service';
import { AdminPlaceReportsController, PlacesController } from './places.controller';
import { PlacesService } from './places.service';

@Module({
  controllers: [PlacesController, AdminPlaceReportsController],
  providers: [PlacesService, PlaceReportsService, AuditService],
  exports: [PlacesService],
})
export class PlacesModule {}
