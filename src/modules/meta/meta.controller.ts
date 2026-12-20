import { Controller, Get, Header } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { buildPlaceEnums } from '../../common/constants/place-meta';
import { Public, ResponseMessage } from '../../common/decorators';
import { MasterDataKind } from '../../database/schemas/master-data.schema';
import { MasterDataService } from '../master-data/master-data.service';

@ApiTags('Meta')
@Controller('meta')
export class MetaController {
  constructor(private readonly masterData: MasterDataService) {}

  @Public()
  @Get('place-enums')
  @Header('Cache-Control', 'public, max-age=3600')
  @ResponseMessage('Place enums retrieved successfully')
  @ApiOperation({
    summary:
      'Master lists for places: categories, tags and facilities (managed in the admin, each { value, label, icon? }), plus time of day, days, statuses, report types, itinerary item types and months ({ value, label })',
  })
  async placeEnums() {
    const [categories, tags, facilities] = await Promise.all([
      this.masterData.options(MasterDataKind.CATEGORY),
      this.masterData.options(MasterDataKind.TAG),
      this.masterData.options(MasterDataKind.FACILITY),
    ]);
    return buildPlaceEnums({ categories, tags, facilities });
  }
}
