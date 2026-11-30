import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { ChatGateway } from './chat.gateway';
import { ChatService } from './chat.service';
import { CommunicationsController } from './communications.controller';
import { CommunicationsService } from './communications.service';

/** Communications Center and live chat (Super Admin WP5). */
@Module({
  imports: [NotificationsModule],
  controllers: [CommunicationsController],
  providers: [CommunicationsService, ChatService, ChatGateway],
})
export class CommunicationsModule {}
