import { Body, Controller, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, ResponseMessage } from '../../common/decorators';
import { AutoPlanDto, PlanTripDto } from './dto/planner.dto';
import { PlannerService } from './planner.service';

@ApiTags('Trip Planner')
@ApiBearerAuth('access-token')
@Controller()
export class PlannerController {
  constructor(private readonly planner: PlannerService) {}

  @Post('planner/trips')
  @ResponseMessage('Trip planned successfully')
  @ApiOperation({
    summary: 'Create a trip with its itinerary planned from the traveller\'s preferences (rule-based, no AI)',
    description:
      'Picks the destination\'s places that match the interests and gives each a day and a time, inside opening hours, grouped by area, with a lunch stop. The trip is then edited with the normal itinerary endpoints.',
  })
  planTrip(@CurrentUser('id') userId: string, @Body() dto: PlanTripDto) {
    return this.planner.planTrip(userId, dto);
  }

  @Post('trips/:id/itinerary/auto-plan')
  @ResponseMessage('Itinerary planned successfully')
  @ApiOperation({
    summary: 'Plan an existing trip\'s itinerary from preferences (rule-based, no AI)',
    description: 'A trip that already has stops needs replace=true; its days and stops are then replaced. Owners and editors only.',
  })
  autoPlan(@CurrentUser('id') userId: string, @Param('id') tripId: string, @Body() dto: AutoPlanDto) {
    return this.planner.autoPlan(userId, tripId, dto);
  }
}
