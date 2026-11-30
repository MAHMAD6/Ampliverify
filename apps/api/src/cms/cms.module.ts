import { Module } from '@nestjs/common';
import { CmsController } from './cms.controller';
import { CmsService } from './cms.service';
import { CareersService } from './careers.service';
import { ContentWorkflowController } from './content-workflow.controller';
import { ContentWorkflowService } from './content-workflow.service';

@Module({
  controllers: [CmsController, ContentWorkflowController],
  providers: [CmsService, CareersService, ContentWorkflowService],
})
export class CmsModule {}
