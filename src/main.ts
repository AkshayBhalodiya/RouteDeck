import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';

async function bootstrap() {
  const logger = new Logger('Bootstrap');
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  configureApp(app);

  const configService = app.get(ConfigService);
  const port = configService.get<number>('port') || 3000;

  await app.listen(port);
  logger.log(`RouteDeck API running at http://localhost:${port}/api/v1`);
  logger.log(`Swagger Docs available at http://localhost:${port}/api/docs`);
  logger.log(`Admin Console available at http://localhost:${port}/admin/`);
}

bootstrap();
