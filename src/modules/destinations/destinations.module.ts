import { Module } from '@nestjs/common';
import { QuickAddPlacesService } from '../admin/quick-add-places.service';
import { PlacesModule } from '../places/places.module';
import { DestinationDiscoveryService } from './destination-discovery.service';
import { DestinationsController } from './destinations.controller';
import { DestinationsService } from './destinations.service';
import { FreePhotosService } from './free-photos.service';

@Module({
  imports: [PlacesModule],
  controllers: [DestinationsController],
  providers: [DestinationsService, QuickAddPlacesService, DestinationDiscoveryService, FreePhotosService],
  exports: [DestinationsService, QuickAddPlacesService, DestinationDiscoveryService, FreePhotosService],
})
export class DestinationsModule {}
