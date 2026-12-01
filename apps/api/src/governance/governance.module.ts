import { Global, Module } from '@nestjs/common';
import { AccountRestrictionsController, AdminInvitationAcceptController, GovernanceAdminController } from './governance.controller';
import { AdminInvitationsService } from './admin-invitations.service';
import { ModerationService } from './moderation.service';
import { Customer360Service } from './customer360.service';
import { ApprovalsService } from './approvals.service';
import { SuperAdminAccessService } from './super-admin-access.service';

/** V2 Super Admin governance (V12 package): moderation, appeals, Customer 360, approvals, Super Admin grants. */
@Global()
@Module({
  controllers: [GovernanceAdminController, AccountRestrictionsController, AdminInvitationAcceptController],
  providers: [ModerationService, Customer360Service, ApprovalsService, SuperAdminAccessService, AdminInvitationsService],
  exports: [ModerationService, ApprovalsService],
})
export class GovernanceModule {}
