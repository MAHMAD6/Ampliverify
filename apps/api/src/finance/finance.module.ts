import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { FinanceController } from './finance.controller';
import { FinanceService } from './finance.service';
import { ReconciliationService } from './reconciliation.service';

/** Revenue & Financial Management and the Unified Reconciliation Center (Super Admin WP2). */
@Module({
  imports: [BillingModule],
  controllers: [FinanceController],
  providers: [FinanceService, ReconciliationService],
  exports: [FinanceService],
})
export class FinanceModule {}
