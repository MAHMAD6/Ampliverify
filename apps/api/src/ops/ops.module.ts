import { Global, Module } from '@nestjs/common';
import { OpsController } from './ops.controller';
import { OpsService } from './ops.service';
import { ProviderBudgetService } from './provider-budget.service';

/** Operations (Super Admin V12 WP6). Global so provider clients can check spending caps. */
@Global()
@Module({
  controllers: [OpsController],
  providers: [OpsService, ProviderBudgetService],
  exports: [ProviderBudgetService],
})
export class OpsModule {}
