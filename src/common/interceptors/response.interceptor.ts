import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { RESPONSE_MESSAGE_KEY } from '../decorators';

export interface StandardSuccessResponse<T = any> {
  success: boolean;
  message: string;
  data: T;
  meta: any;
  timestamp: string;
}

@Injectable()
export class ResponseInterceptor<T>
  implements NestInterceptor<T, StandardSuccessResponse<T>>
{
  constructor(private readonly reflector: Reflector) {}

  intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Observable<StandardSuccessResponse<T>> {
    const customMessage = this.reflector.getAllAndOverride<string>(
      RESPONSE_MESSAGE_KEY,
      [context.getHandler(), context.getClass()],
    );

    return next.handle().pipe(
      map((payload) => {
        if (
          payload &&
          typeof payload === 'object' &&
          'success' in payload &&
          'timestamp' in payload
        ) {
          return payload;
        }

        let data = payload ?? null;
        let meta: any = null;
        let message = customMessage || 'Request successful';

        if (
          payload &&
          typeof payload === 'object' &&
          'data' in payload &&
          ('meta' in payload || 'message' in payload)
        ) {
          data = payload.data ?? null;
          meta = payload.meta ?? null;
          if (payload.message) {
            message = payload.message;
          }
        }

        return {
          success: true,
          message,
          data,
          meta,
          timestamp: new Date().toISOString(),
        };
      }),
    );
  }
}
