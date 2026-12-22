import { Module } from '@nestjs/common';
import { DestinationsModule } from '../destinations/destinations.module';
import { PlacesModule } from '../places/places.module';
import { AdminImportService } from './admin-import.service';
import { AdminController } from './admin.controller';
import { AuditService } from './audit.service';
import { AdminExportService } from './admin-export.service';
import { QuickAddPlacesService } from './quick-add-places.service';

@Module({
  imports: [DestinationsModule, PlacesModule],
  controllers: [AdminController],
  providers: [AdminImportService, AuditService, AdminExportService, QuickAddPlacesService],
})
export class AdminModule {}
