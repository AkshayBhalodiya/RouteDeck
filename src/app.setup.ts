import { ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import * as fs from 'fs';
import helmet from 'helmet';
import * as path from 'path';
import { registerLegalPages } from './common/legal/legal-pages';

function resolveAdminDir(): string {
  const candidates = [
    path.join(process.cwd(), 'public', 'admin'),
    path.join(__dirname, '..', 'public', 'admin'),
    path.join(__dirname, '..', '..', 'public', 'admin'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) {
      return dir;
    }
  }
  return candidates[0];
}

export function configureApp(app: NestExpressApplication) {
  app.use(
    helmet({
      contentSecurityPolicy: false,
    }),
  );
  app.enableCors({
    origin: true,
    credentials: true,
  });

  const adminDir = resolveAdminDir();
  const httpAdapter = app.getHttpAdapter().getInstance();
  httpAdapter.get(['/admin', '/admin/'], (_req: any, res: any) => {
    res.sendFile(path.join(adminDir, 'index.html'));
  });
  httpAdapter.get('/admin/styles.css', (_req: any, res: any) => {
    res.sendFile(path.join(adminDir, 'styles.css'));
  });
  httpAdapter.get('/admin/admin.js', (_req: any, res: any) => {
    res.sendFile(path.join(adminDir, 'admin.js'));
  });
  httpAdapter.get('/admin/place-editor.js', (_req: any, res: any) => {
    res.sendFile(path.join(adminDir, 'place-editor.js'));
  });
  httpAdapter.get('/admin/quick-add.js', (_req: any, res: any) => {
    res.sendFile(path.join(adminDir, 'quick-add.js'));
  });
  httpAdapter.get('/admin/logo.png', (_req: any, res: any) => {
    res.sendFile(path.join(adminDir, 'logo.png'));
  });

  // Privacy policy, terms and account deletion: public pages linked from Google Play.
  registerLegalPages(httpAdapter);

  app.useStaticAssets(path.join(process.cwd(), 'uploads'), {
    prefix: '/uploads/',
  });

  app.setGlobalPrefix('api/v1');

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const swaggerConfig = new DocumentBuilder()
    .setTitle('RouteDeck API')
    .setDescription(
      'RouteDeck — AI-powered travel planning backend REST API (V1)',
    )
    .setVersion('1.0.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        in: 'header',
      },
      'access-token',
    )
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document, {
    customCssUrl:
      'https://cdnjs.cloudflare.com/ajax/libs/swagger-ui/5.18.2/swagger-ui.min.css',
    customJs: [
      'https://cdnjs.cloudflare.com/ajax/libs/swagger-ui/5.18.2/swagger-ui-bundle.min.js',
      'https://cdnjs.cloudflare.com/ajax/libs/swagger-ui/5.18.2/swagger-ui-standalone-preset.min.js',
    ],
    swaggerOptions: {
      persistAuthorization: true,
    },
  });
}
