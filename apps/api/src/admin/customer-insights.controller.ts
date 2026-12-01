import { Controller, Get, Query } from '@nestjs/common';
import { CurrentActor } from '../common/decorators/current-actor.decorator';
import { AuthenticatedActor } from '../common/types/actor.type';
import { CustomerInsightsService } from './customer-insights.service';

@Controller('admin/customer-insights')
export class CustomerInsightsController {
  constructor(private readonly insights: CustomerInsightsService) {}

  @Get('buyers')
  buyers(@CurrentActor() a: AuthenticatedActor, @Query('q') q?: string) {
    return this.insights.buyers(a.userId, typeof q === 'string' ? q : undefined);
  }

  @Get('data-requests')
  dataRequests(@CurrentActor() a: AuthenticatedActor) {
    return this.insights.dataRequests(a.userId);
  }

  @Get('billing-disputes')
  billingDisputes(@CurrentActor() a: AuthenticatedActor) {
    return this.insights.billingDisputes(a.userId);
  }
}
