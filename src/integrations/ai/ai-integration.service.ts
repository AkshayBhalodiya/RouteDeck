import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface AiItineraryContext {
  destinationName: string;
  localCurrency: string;
  startDate: string;
  endDate: string;
  travelersCount: number;
  budgetAmount: number;
  budgetCurrency: string;
  travelStyle: string[];
  travelPace: string;
  additionalInstructions?: string;
  places: Array<{
    id: string;
    name: string;
    category: string;
    description: string;
    estimatedVisitMinutes: number;
    ticketPrice: number | null;
    localCurrency: string;
  }>;
}

@Injectable()
export class AiIntegrationService {
  private readonly logger = new Logger(AiIntegrationService.name);

  constructor(private readonly configService: ConfigService) {}

  async generateStructuredItinerary(
    ctx: AiItineraryContext,
  ): Promise<{
    result: Record<string, any>;
    provider: string;
    model: string;
    usage: Record<string, any>;
  }> {
    const apiKey = this.configService.get<string>('ai.apiKey');
    const provider = this.configService.get<string>('ai.provider') || 'openai';
    const model = this.configService.get<string>('ai.model') || 'gpt-4o-mini';

    if (apiKey) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15000);

        const prompt = `Create a JSON travel itinerary for ${ctx.destinationName} from ${ctx.startDate} to ${ctx.endDate} for ${ctx.travelersCount} travelers. Budget: ${ctx.budgetAmount} ${ctx.budgetCurrency}. Pace: ${ctx.travelPace}. Styles: ${ctx.travelStyle.join(', ')}. Instructions: ${ctx.additionalInstructions || 'None'}. Use ONLY these verified places (preserve exact placeId, do not invent prices/hours): ${JSON.stringify(
          ctx.places.map((p) => ({
            placeId: p.id,
            name: p.name,
            category: p.category,
            estimatedVisitMinutes: p.estimatedVisitMinutes,
          })),
        )}. Return JSON: { "destination": string, "days": [{ "dayNumber": number, "title": string, "activities": [{ "name": string, "placeId": string|null, "startTime": "HH:mm", "endTime": "HH:mm", "estimatedCost": { "amount": number, "currency": string }, "reason": string }] }] }`;

        const res = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model,
            response_format: { type: 'json_object' },
            messages: [
              {
                role: 'system',
                content:
                  'You are RouteDeck AI travel planner. Never invent verified prices or opening hours.',
              },
              { role: 'user', content: prompt },
            ],
          }),
          signal: controller.signal,
        });
        clearTimeout(timeout);

        if (res.ok) {
          const json: any = await res.json();
          const content = json.choices?.[0]?.message?.content;
          if (content) {
            const parsed = JSON.parse(content);
            return {
              result: parsed,
              provider,
              model,
              usage: json.usage || {},
            };
          }
        }
      } catch (err) {
        this.logger.warn(
          `AI provider call failed, using deterministic grounded planner: ${(err as Error).message}`,
        );
      }
    }

    // Deterministic, grounded fallback using real DB places without fabricating prices/hours
    const start = new Date(ctx.startDate);
    const end = new Date(ctx.endDate);
    const dayCount = Math.max(
      1,
      Math.min(
        14,
        Math.round((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000)) +
          1,
      ),
    );

    const perDayCount =
      ctx.travelPace === 'RELAXED' ? 2 : ctx.travelPace === 'PACKED' ? 4 : 3;

    const days: any[] = [];
    let placeIdx = 0;

    for (let d = 1; d <= dayCount; d++) {
      const activities: any[] = [];
      for (let slot = 0; slot < perDayCount; slot++) {
        if (ctx.places.length === 0) break;
        const p = ctx.places[placeIdx % ctx.places.length];
        placeIdx++;

        const startHour = 9 + slot * 3;
        const endHour = startHour + Math.max(1, Math.round((p.estimatedVisitMinutes || 120) / 60));

        activities.push({
          name: p.name,
          placeId: p.id,
          startTime: `${String(startHour).padStart(2, '0')}:00`,
          endTime: `${String(Math.min(22, endHour)).padStart(2, '0')}:00`,
          estimatedCost: {
            amount: p.ticketPrice ?? 0,
            currency: p.localCurrency || ctx.budgetCurrency || 'USD',
          },
          reason: `Matches ${ctx.travelStyle.join(', ') || 'your'} preferences (${p.category})`,
        });
      }

      days.push({
        dayNumber: d,
        title: `Explore ${ctx.destinationName} — Day ${d}`,
        activities,
      });
    }

    return {
      result: {
        destination: ctx.destinationName,
        days,
      },
      provider: 'grounded-planner',
      model: 'deterministic-v1',
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    };
  }
}
