import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { GrowthController } from './growth.controller';
import { GrowthService } from './growth.service';

/** Marketing & Growth (Super Admin V12): promo codes and acquisition analytics. */
@Module({
  imports: [BillingModule],
  controllers: [GrowthController],
  providers: [GrowthService],
})
export class GrowthModule {}
