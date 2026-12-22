import { Module } from '@nestjs/common';
import { ItineraryModule } from '../itinerary/itinerary.module';
import { PlannerController } from './planner.controller';
import { PlannerService } from './planner.service';

@Module({
  imports: [ItineraryModule],
  controllers: [PlannerController],
  providers: [PlannerService],
})
export class PlannerModule {}
