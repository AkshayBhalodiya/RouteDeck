import { Module } from '@nestjs/common';
import { DestinationsModule } from '../destinations/destinations.module';
import { PlacesModule } from '../places/places.module';
import { AdminController } from './admin.controller';

@Module({
  imports: [DestinationsModule, PlacesModule],
  controllers: [AdminController],
})
export class AdminModule {}
