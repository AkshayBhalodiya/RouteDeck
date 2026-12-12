import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ResponseMessage } from '../../common/decorators';
import { haversineDistanceKm } from '../../common/utils/geo.util';
import { MapsIntegrationService } from '../../integrations/maps/maps-integration.service';
import {
  DirectionsDto,
  GeocodeQueryDto,
  LatLngDto,
  OptimizeRouteDto,
} from './dto/maps.dto';

@ApiTags('Maps & Routes')
@ApiBearerAuth('access-token')
@Controller('maps')
export class MapsController {
  constructor(private readonly mapsIntegration: MapsIntegrationService) {}

  @Get('geocode')
  @ResponseMessage('Geocoding completed')
  @ApiOperation({ summary: 'Geocode an address to coordinates' })
  geocode(@Query() query: GeocodeQueryDto) {
    return this.mapsIntegration.geocode(query.address);
  }

  @Get('reverse-geocode')
  @ResponseMessage('Reverse geocoding completed')
  @ApiOperation({ summary: 'Reverse geocode coordinates to address' })
  reverseGeocode(@Query() query: LatLngDto) {
    return this.mapsIntegration.reverseGeocode(query.latitude, query.longitude);
  }

  @Post('directions')
  @HttpCode(HttpStatus.OK)
  @ResponseMessage('Directions retrieved successfully')
  @ApiOperation({ summary: 'Get directions, distance, and duration between points' })
  directions(@Body() dto: DirectionsDto) {
    return this.mapsIntegration.directions(
      dto.origin,
      dto.destination,
      dto.travelMode,
    );
  }

  @Post('optimize-route')
  @HttpCode(HttpStatus.OK)
  @ResponseMessage('Route optimized successfully')
  @ApiOperation({ summary: 'Optimize multi-stop waypoint order' })
  optimizeRoute(@Body() dto: OptimizeRouteDto) {
    if (dto.waypoints.length < 2) {
      throw new BadRequestException('At least 2 waypoints are required');
    }

    // Nearest-neighbor TSP heuristic starting from waypoint[0]
    const remaining = dto.waypoints.map((wp, index) => ({ ...wp, originalIndex: index }));
    const ordered = [remaining.shift()!];
    let totalDistanceKm = 0;

    while (remaining.length > 0) {
      const current = ordered[ordered.length - 1];
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < remaining.length; i++) {
        const d = haversineDistanceKm(
          current.latitude,
          current.longitude,
          remaining[i].latitude,
          remaining[i].longitude,
        );
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      totalDistanceKm += bestDist;
      ordered.push(remaining.splice(bestIdx, 1)[0]);
    }

    return {
      optimizedWaypoints: ordered,
      totalDistanceKm: Number(totalDistanceKm.toFixed(2)),
      travelMode: dto.travelMode || 'DRIVING',
    };
  }
}
