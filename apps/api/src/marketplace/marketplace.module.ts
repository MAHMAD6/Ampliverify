import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { CommerceService } from './commerce.service';
import { CommissionAdminController } from './commission.controller';
import { CommissionService } from './commission.service';
import { DealsService } from './deals.service';
import { MarketplaceAdminController, MarketplaceController, MarketplacePublicController } from './marketplace.controller';
import { MarketplaceService } from './marketplace.service';

@Module({
  imports: [BillingModule],
  controllers: [MarketplacePublicController, MarketplaceController, MarketplaceAdminController, CommissionAdminController],
  providers: [MarketplaceService, DealsService, CommerceService, CommissionService],
  exports: [MarketplaceService],
})
export class MarketplaceModule {}
