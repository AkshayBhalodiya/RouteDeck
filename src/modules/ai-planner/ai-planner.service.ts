import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { dateStatus } from '../trips/trip-date-status';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  AiJobStatus,
  PlaceStatus,
  PUBLIC_PLACE_FILTER,
  InvitationStatus,
  ItineraryItemType,
  NotificationType,
  TripRole,
  TripStatus,
} from '../../common/enums';
import {
  AiGenerationJob,
  AiGenerationJobDocument,
} from '../../database/schemas/ai-generation-job.schema';
import {
  Destination,
  DestinationDocument,
} from '../../database/schemas/destination.schema';
import {
  ItineraryDay,
  ItineraryDayDocument,
} from '../../database/schemas/itinerary-day.schema';
import {
  ItineraryItem,
  ItineraryItemDocument,
} from '../../database/schemas/itinerary-item.schema';
import {
  ItineraryVersion,
  ItineraryVersionDocument,
} from '../../database/schemas/itinerary-version.schema';
import { Place, PlaceDocument } from '../../database/schemas/place.schema';
import {
  TripMember,
  TripMemberDocument,
} from '../../database/schemas/trip-member.schema';
import { Trip, TripDocument } from '../../database/schemas/trip.schema';
import {
  UserPreference,
  UserPreferenceDocument,
} from '../../database/schemas/user-preference.schema';
import { AiIntegrationService } from '../../integrations/ai/ai-integration.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  GenerateAiItineraryDto,
  ModifyAiItineraryDto,
  SaveAiItineraryDto,
} from './dto/ai-planner.dto';

@Injectable()
export class AiPlannerService {
  constructor(
    @InjectModel(AiGenerationJob.name)
    private readonly jobModel: Model<AiGenerationJobDocument>,
    @InjectModel(ItineraryVersion.name)
    private readonly versionModel: Model<ItineraryVersionDocument>,
    @InjectModel(Destination.name)
    private readonly destinationModel: Model<DestinationDocument>,
    @InjectModel(Place.name) private readonly placeModel: Model<PlaceDocument>,
    @InjectModel(UserPreference.name)
    private readonly prefModel: Model<UserPreferenceDocument>,
    @InjectModel(Trip.name) private readonly tripModel: Model<TripDocument>,
    @InjectModel(TripMember.name)
    private readonly tripMemberModel: Model<TripMemberDocument>,
    @InjectModel(ItineraryDay.name)
    private readonly dayModel: Model<ItineraryDayDocument>,
    @InjectModel(ItineraryItem.name)
    private readonly itemModel: Model<ItineraryItemDocument>,
    private readonly aiIntegration: AiIntegrationService,
    private readonly notificationsService: NotificationsService,
  ) {}

  private validateDates(startDate: string, endDate: string) {
    const s = new Date(startDate);
    const e = new Date(endDate);
    if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime()) || e < s) {
      throw new BadRequestException('Invalid startDate or endDate');
    }
  }

  private async buildContext(userId: string, dto: GenerateAiItineraryDto) {
    this.validateDates(dto.startDate, dto.endDate);
    const destination = await this.destinationModel
      .findById(dto.destinationId)
      .exec();
    if (!destination) {
      throw new NotFoundException('Destination not found');
    }

    const [places, prefs] = await Promise.all([
      this.placeModel
        .find({ ...PUBLIC_PLACE_FILTER, destinationId: dto.destinationId, status: PlaceStatus.ACTIVE })
        .sort({ rating: -1 })
        .limit(30)
        .exec(),
      this.prefModel.findOne({ userId }).exec(),
    ]);

    return {
      destination,
      context: {
        destinationName: destination.name,
        localCurrency: destination.localCurrency,
        startDate: dto.startDate,
        endDate: dto.endDate,
        travelersCount: dto.travelersCount || 1,
        budgetAmount: dto.budget?.amount ?? 0,
        budgetCurrency: (
          dto.budget?.currency ||
          prefs?.preferredCurrency ||
          destination.localCurrency ||
          'USD'
        ).toUpperCase(),
        travelStyle:
          dto.travelStyle && dto.travelStyle.length > 0
            ? dto.travelStyle
            : prefs?.travelStyle || [],
        travelPace: dto.travelPace || prefs?.travelPace || 'BALANCED',
        additionalInstructions: dto.additionalInstructions,
        places: places.map((p) => ({
          id: p._id,
          name: p.name,
          category: p.category,
          description: p.description,
        })),
      },
    };
  }

  async startGeneration(userId: string, dto: GenerateAiItineraryDto) {
    const { context } = await this.buildContext(userId, dto);

    const job = await this.jobModel.create({
      userId,
      destinationId: dto.destinationId,
      requestPayload: dto,
      status: AiJobStatus.PROCESSING,
      revisionNumber: 1,
    });

    // Process asynchronously without blocking HTTP 202 response
    setImmediate(async () => {
      try {
        const generated =
          await this.aiIntegration.generateStructuredItinerary(context);
        job.status = AiJobStatus.COMPLETED;
        job.result = generated.result;
        job.provider = generated.provider;
        job.aiModel = generated.model;
        job.usage = generated.usage;
        await job.save();

        await this.versionModel.create({
          aiJobId: job._id,
          versionNumber: 1,
          instruction: dto.additionalInstructions || 'Initial generation',
          snapshot: generated.result,
          createdBy: userId,
        });

        await this.notificationsService.createNotification({
          userId,
          type: NotificationType.ITINERARY_COMPLETED,
          title: 'AI Itinerary Ready',
          message: `Your AI itinerary for ${context.destinationName} is ready to review.`,
          metadata: { jobId: job._id },
        });
      } catch (err) {
        job.status = AiJobStatus.FAILED;
        job.errorMessage = (err as Error).message;
        await job.save();
      }
    });

    return {
      jobId: job._id,
      status: AiJobStatus.PROCESSING,
    };
  }

  async getJobStatus(userId: string, jobId: string) {
    const job = await this.jobModel.findById(jobId).exec();
    if (!job) {
      throw new NotFoundException('AI generation job not found');
    }
    if (job.userId !== userId) {
      throw new ForbiddenException('You do not have access to this job');
    }
    return {
      jobId: job._id,
      status: job.status,
      revisionNumber: job.revisionNumber,
      provider: job.provider,
      model: job.aiModel,
      result: job.result,
      errorMessage: job.errorMessage,
      savedTripId: job.savedTripId,
    };
  }

  async preview(userId: string, dto: GenerateAiItineraryDto) {
    const { context } = await this.buildContext(userId, dto);
    const generated =
      await this.aiIntegration.generateStructuredItinerary(context);
    return {
      provider: generated.provider,
      model: generated.model,
      result: generated.result,
    };
  }

  async regenerate(userId: string, jobId: string) {
    const job = await this.jobModel.findById(jobId).exec();
    if (!job) throw new NotFoundException('AI itinerary job not found');
    if (job.userId !== userId) throw new ForbiddenException('Access denied');

    const { context } = await this.buildContext(
      userId,
      job.requestPayload as GenerateAiItineraryDto,
    );
    const generated =
      await this.aiIntegration.generateStructuredItinerary(context);

    job.revisionNumber += 1;
    job.status = AiJobStatus.COMPLETED;
    job.result = generated.result;
    job.provider = generated.provider;
    job.aiModel = generated.model;
    job.usage = generated.usage;
    await job.save();

    await this.versionModel.create({
      aiJobId: job._id,
      versionNumber: job.revisionNumber,
      instruction: 'Regenerated itinerary',
      snapshot: generated.result,
      createdBy: userId,
    });

    return {
      jobId: job._id,
      revisionNumber: job.revisionNumber,
      result: job.result,
    };
  }

  async modify(userId: string, jobId: string, dto: ModifyAiItineraryDto) {
    const job = await this.jobModel.findById(jobId).exec();
    if (!job) throw new NotFoundException('AI itinerary job not found');
    if (job.userId !== userId) throw new ForbiddenException('Access denied');

    const payload = job.requestPayload as GenerateAiItineraryDto;
    const { context } = await this.buildContext(userId, {
      ...payload,
      additionalInstructions: `${payload.additionalInstructions || ''} | Modification: ${dto.instruction}`,
    });

    const generated =
      await this.aiIntegration.generateStructuredItinerary(context);

    job.revisionNumber += 1;
    job.result = generated.result;
    job.provider = generated.provider;
    job.aiModel = generated.model;
    job.usage = generated.usage;
    await job.save();

    await this.versionModel.create({
      aiJobId: job._id,
      versionNumber: job.revisionNumber,
      instruction: dto.instruction,
      snapshot: generated.result,
      createdBy: userId,
    });

    return {
      jobId: job._id,
      revisionNumber: job.revisionNumber,
      result: job.result,
    };
  }

  async saveToTrip(userId: string, jobId: string, dto: SaveAiItineraryDto) {
    const job = await this.jobModel.findById(jobId).exec();
    if (!job) throw new NotFoundException('AI itinerary job not found');
    if (job.userId !== userId) throw new ForbiddenException('Access denied');
    if (job.status !== AiJobStatus.COMPLETED || !job.result) {
      throw new BadRequestException('AI itinerary is not completed yet');
    }

    const payload = job.requestPayload as GenerateAiItineraryDto;
    const dest = await this.destinationModel
      .findById(job.destinationId)
      .exec();

    const trip = await this.tripModel.create({
      ownerId: userId,
      destinationId: job.destinationId,
      name: dto.tripName || `${dest?.name || 'AI'} Trip`,
      description: payload.additionalInstructions || 'AI-generated itinerary',
      startDate: payload.startDate,
      endDate: payload.endDate,
      budgetAmount: payload.budget?.amount ?? 0,
      budgetCurrency: (
        payload.budget?.currency ||
        dest?.localCurrency ||
        'USD'
      ).toUpperCase(),
      travelersCount: payload.travelersCount || 1,
      status: dateStatus(TripStatus.PLANNING, payload.startDate, payload.endDate),
    });

    await this.tripMemberModel.create({
      tripId: trip._id,
      userId,
      role: TripRole.OWNER,
      invitationStatus: InvitationStatus.ACCEPTED,
      canInvite: true,
    });

    const days: any[] = job.result.days || [];
    const startDateObj = new Date(payload.startDate);

    for (const d of days) {
      const dayDate = new Date(
        startDateObj.getTime() + ((d.dayNumber || 1) - 1) * 86400000,
      )
        .toISOString()
        .slice(0, 10);

      const savedDay = await this.dayModel.create({
        tripId: trip._id,
        dayNumber: d.dayNumber,
        date: dayDate,
        title: d.title || `Day ${d.dayNumber}`,
      });

      const activities: any[] = d.activities || [];
      for (let i = 0; i < activities.length; i++) {
        const act = activities[i];
        let validPlaceId: string | null = null;
        if (act.placeId) {
          const exists = await this.placeModel.exists({ ...PUBLIC_PLACE_FILTER, _id: act.placeId });
          if (exists) validPlaceId = act.placeId;
        }

        await this.itemModel.create({
          tripId: trip._id,
          itineraryDayId: savedDay._id,
          placeId: validPlaceId,
          type: validPlaceId
            ? ItineraryItemType.PLACE
            : ItineraryItemType.ACTIVITY,
          name: act.name,
          description: act.reason || '',
          startTime: act.startTime || null,
          endTime: act.endTime || null,
          estimatedCost: act.estimatedCost?.amount ?? 0,
          currency: (
            act.estimatedCost?.currency ||
            trip.budgetCurrency ||
            'USD'
          ).toUpperCase(),
          displayOrder: i + 1,
        });
      }
    }

    job.savedTripId = trip._id;
    await job.save();

    return {
      tripId: trip._id,
      jobId: job._id,
      status: 'SAVED',
    };
  }
}
