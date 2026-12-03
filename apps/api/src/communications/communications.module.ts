import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { ChatGateway } from './chat.gateway';
import { ChatService } from './chat.service';
import { CommunicationsController } from './communications.controller';
import { CommunicationsService } from './communications.service';
import { SesFeedbackController } from './ses-feedback.controller';
import { SesFeedbackService } from './ses-feedback.service';

/** Communications Center and live chat (Super Admin WP5). */
@Module({
  imports: [NotificationsModule],
  controllers: [CommunicationsController, SesFeedbackController],
  providers: [CommunicationsService, ChatService, ChatGateway, SesFeedbackService],
})
export class CommunicationsModule {}
