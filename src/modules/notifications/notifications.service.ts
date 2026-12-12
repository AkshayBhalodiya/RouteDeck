import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import * as nodemailer from 'nodemailer';
import { NotificationType } from '../../common/enums';
import { buildPaginationMeta } from '../../common/dto/pagination.dto';
import {
  Notification,
  NotificationDocument,
} from '../../database/schemas/notification.schema';

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private transporter: nodemailer.Transporter | null = null;

  constructor(
    @InjectModel(Notification.name)
    private readonly notificationModel: Model<NotificationDocument>,
    private readonly configService: ConfigService,
  ) {
    const host = this.configService.get<string>('mail.host');
    const user = this.configService.get<string>('mail.user');
    const pass = this.configService.get<string>('mail.pass');
    const port = this.configService.get<number>('mail.port') || 587;

    if (host && user && pass) {
      this.transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: { user, pass },
      });
    }
  }

  async createNotification(params: {
    userId: string;
    type: NotificationType;
    title: string;
    message: string;
    metadata?: Record<string, any> | null;
  }) {
    const created = await this.notificationModel.create({
      userId: params.userId,
      type: params.type,
      title: params.title,
      message: params.message,
      metadata: params.metadata ?? null,
    });
    return created.toJSON();
  }

  async sendEmail(params: {
    to: string;
    subject: string;
    text: string;
    html?: string;
  }) {
    const from = this.configService.get<string>('mail.from') || 'no-reply@routedeck.com';
    if (!this.transporter) {
      this.logger.log(`[DEV EMAIL] To=${params.to} Subject="${params.subject}"`);
      return { delivered: false, mode: 'log' };
    }
    try {
      await this.transporter.sendMail({
        from,
        to: params.to,
        subject: params.subject,
        text: params.text,
        html: params.html,
      });
      return { delivered: true, mode: 'smtp' };
    } catch (err) {
      this.logger.warn(`Email delivery failed for ${params.to}: ${(err as Error).message}`);
      return { delivered: false, mode: 'error' };
    }
  }

  async listForUser(userId: string, page = 1, limit = 20) {
    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      this.notificationModel
        .find({ userId })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.notificationModel.countDocuments({ userId }),
    ]);

    return {
      data: items.map((i) => i.toJSON()),
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async markAsRead(userId: string, notificationId: string) {
    const item = await this.notificationModel.findOneAndUpdate(
      { _id: notificationId, userId },
      { isRead: true, readAt: new Date() },
      { new: true },
    );
    if (!item) {
      throw new NotFoundException('Notification not found');
    }
    return item.toJSON();
  }

  async markAllAsRead(userId: string) {
    await this.notificationModel.updateMany(
      { userId, isRead: false },
      { isRead: true, readAt: new Date() },
    );
    return null;
  }
}
