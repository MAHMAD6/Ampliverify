import { CanActivate, ExecutionContext, ForbiddenException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { RbacService } from '../rbac/rbac.service';
import { RequestWithActor } from '../common/types/request-with-actor.type';
import { PlatformService } from './platform.service';
import { ModerationService } from '../governance/moderation.service';
import { stepUpRequired } from '../common/utils/step-up';

/** Routes a system-restricted account can still use: see its restriction and appeal it. */
const RESTRICTED_ALLOWED = ['/api/v1/user/account/restrictions', '/api/v1/user/account/appeals'];

/**
 * Runs after authentication. Maintenance mode refuses product (`/user`)
 * requests from everyone except platform operators; "Require MFA for admins"
 * refuses `/admin` requests from sessions without two-factor enabled.
 * Customer restrictions (V4 guide §8) are enforced here on every request:
 * an active SYSTEM suspension or ban refuses everything except the
 * restriction and appeal endpoints; an active MARKETPLACE restriction refuses
 * marketplace writes (listing, buying, offers, messages, payouts) while SEO
 * tools and past purchases stay available.
 */
@Injectable()
export class PlatformGuard implements CanActivate {
  constructor(
    private readonly platform: PlatformService,
    private readonly rbac: RbacService,
    private readonly moderation: ModerationService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<RequestWithActor>();
    const actor = req.actor;
    if (!actor) return true;
    const path = (req.originalUrl ?? req.url ?? '').split('?')[0];

    if (!RESTRICTED_ALLOWED.includes(path.replace(/\/$/, ''))) {
      const restriction = await this.moderation.blockingFor(actor.userId);
      if (restriction.system) {
        throw new ForbiddenException({ code: 'ACCOUNT_RESTRICTED', message: restriction.system.action === 'BAN' ? 'This account is banned. You can review the decision and appeal under Account → Restrictions.' : 'This account is suspended. You can review the decision and appeal under Account → Restrictions.' });
      }
      if (restriction.marketplace && req.method !== 'GET' && req.method !== 'HEAD' && path.includes('/api/v1/user/marketplace/')) {
        throw new ForbiddenException({ code: 'MARKETPLACE_RESTRICTED', message: 'Your marketplace access is restricted. SEO tools and past purchases remain available. You can appeal under Account → Restrictions.' });
      }
    }

    if (path.includes('/api/v1/user/')) {
      const g = await this.platform.general();
      if (g.maintenanceMode === true && !(await this.rbac.hasPermission(actor.userId, 'system.read'))) {
        throw new ServiceUnavailableException({ code: 'MAINTENANCE', message: g.maintenanceMessage?.trim() || 'AmpliVerify is undergoing scheduled maintenance. Please try again shortly.' });
      }
    }

    if (path.includes('/api/v1/admin/') && path.replace(/\/$/, '') !== '/api/v1/admin/me') {
      const s = await this.platform.security();
      // Administrators must use two-factor authentication (V4 guide §4). Always
      // enforced where step-up is (production by default); elsewhere only when
      // the Security Policy setting turns it on.
      if ((s.requireAdminMfa === true || stepUpRequired()) && !actor.mfa) {
        throw new ForbiddenException({ code: 'MFA_REQUIRED', message: 'Turn on two-factor authentication in Account Security to use the admin console.' });
      }
    }
    return true;
  }
}
