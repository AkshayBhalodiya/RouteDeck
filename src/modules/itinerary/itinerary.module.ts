import { Module } from '@nestjs/common';
import { ItineraryController, SharedItineraryController } from './itinerary.controller';
import { ItineraryService } from './itinerary.service';

@Module({
  controllers: [ItineraryController, SharedItineraryController],
  providers: [ItineraryService],
  exports: [ItineraryService],
})
export class ItineraryModule {}
