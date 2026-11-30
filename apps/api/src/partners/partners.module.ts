import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { PartnersAdminController, PartnersController } from './partners.controller';
import { PartnersService } from './partners.service';

/** Partnerships & Affiliates (Super Admin WP4). */
@Module({
  imports: [BillingModule],
  controllers: [PartnersController, PartnersAdminController],
  providers: [PartnersService],
})
export class PartnersModule {}
