import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Public, ResponseMessage } from '../../common/decorators';
import { CurrencyIntegrationService } from '../../integrations/currency/currency-integration.service';

@ApiTags('Currency')
@Controller('currency')
export class CurrencyController {
  constructor(
    private readonly currencyIntegration: CurrencyIntegrationService,
  ) {}

  @Public()
  @Get('supported')
  @ResponseMessage('Supported currencies retrieved successfully')
  @ApiOperation({ summary: 'List supported ISO 4217 currencies' })
  supported() {
    return this.currencyIntegration.getSupportedCurrencies();
  }

  @Public()
  @Get('rates')
  @ResponseMessage('Exchange rates retrieved successfully')
  @ApiOperation({ summary: 'Get latest exchange rates for a base currency' })
  @ApiQuery({ name: 'base', required: false, example: 'USD' })
  rates(@Query('base') base = 'USD') {
    return this.currencyIntegration.getRates(base);
  }

  @Public()
  @Get('convert')
  @ResponseMessage('Currency converted successfully')
  @ApiOperation({ summary: 'Convert an amount between two currencies' })
  @ApiQuery({ name: 'amount', example: 100 })
  @ApiQuery({ name: 'from', example: 'USD' })
  @ApiQuery({ name: 'to', example: 'INR' })
  convert(
    @Query('amount') amountStr: string,
    @Query('from') from: string,
    @Query('to') to: string,
  ) {
    const amount = parseFloat(amountStr);
    if (Number.isNaN(amount) || amount < 0 || !from || !to) {
      throw new BadRequestException('Invalid conversion parameters');
    }
    return this.currencyIntegration.convert(amount, from, to);
  }
}
