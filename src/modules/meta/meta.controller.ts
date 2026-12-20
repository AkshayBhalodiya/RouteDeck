import { Controller, Get, Header } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { buildPlaceEnums } from '../../common/constants/place-meta';
import { Public, ResponseMessage } from '../../common/decorators';

@ApiTags('Meta')
@Controller('meta')
export class MetaController {
  @Public()
  @Get('place-enums')
  @Header('Cache-Control', 'public, max-age=3600')
  @ResponseMessage('Place enums retrieved successfully')
  @ApiOperation({
    summary:
      'Master lists for places: categories, tags, facilities, time of day, days, statuses, report types and itinerary item types, each as { value, label }',
  })
  placeEnums() {
    return buildPlaceEnums();
  }
}
