import { Module } from '@nestjs/common';
import { AuditService } from '../admin/audit.service';
import { AdminFeedbackController, FeedbackController } from './feedback.controller';
import { FeedbackService } from './feedback.service';

@Module({
  controllers: [FeedbackController, AdminFeedbackController],
  providers: [FeedbackService, AuditService],
})
export class FeedbackModule {}
