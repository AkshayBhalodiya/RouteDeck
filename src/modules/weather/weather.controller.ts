import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Public, ResponseMessage } from '../../common/decorators';
import { WeatherIntegrationService } from '../../integrations/weather/weather-integration.service';

@ApiTags('Weather')
@Controller('weather')
export class WeatherController {
  constructor(private readonly weatherIntegration: WeatherIntegrationService) {}

  @Public()
  @Get('current')
  @ResponseMessage('Current weather retrieved')
  @ApiOperation({ summary: 'Get current weather for coordinates' })
  @ApiQuery({ name: 'latitude', example: 15.2993 })
  @ApiQuery({ name: 'longitude', example: 74.124 })
  async current(
    @Query('latitude') latitude: string,
    @Query('longitude') longitude: string,
  ) {
    const data = await this.weatherIntegration.getWeather(
      parseFloat(latitude),
      parseFloat(longitude),
    );
    return {
      location: data.location,
      temperature: data.temperature,
      unit: data.unit,
      conditionCode: data.conditionCode,
      humidity: data.humidity,
      provider: data.provider,
      lastUpdated: data.lastUpdated,
    };
  }

  @Public()
  @Get('forecast')
  @ResponseMessage('Weather forecast retrieved')
  @ApiOperation({ summary: 'Get weather forecast for coordinates' })
  @ApiQuery({ name: 'latitude', example: 15.2993 })
  @ApiQuery({ name: 'longitude', example: 74.124 })
  forecast(
    @Query('latitude') latitude: string,
    @Query('longitude') longitude: string,
  ) {
    return this.weatherIntegration.getWeather(
      parseFloat(latitude),
      parseFloat(longitude),
    );
  }
}
