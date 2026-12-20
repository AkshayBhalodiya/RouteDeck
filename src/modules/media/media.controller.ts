import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Model } from 'mongoose';
import { memoryStorage } from 'multer';
import { CurrentUser, Public, ResponseMessage, Roles } from '../../common/decorators';
import { UserRole } from '../../common/enums';
import { readImageInfo } from '../../common/utils/image-info.util';
import { MediaFile, MediaFileDocument } from '../../database/schemas/media-file.schema';

/** Vercel rejects request bodies over ~4.5 MB, so keep uploads under that. */
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const MIN_IMAGE_WIDTH = 600;
export const MIN_IMAGE_HEIGHT = 400;
export const MAX_IMAGE_SIDE = 10000;

const IMAGE_INTERCEPTOR = FileInterceptor('file', {
  storage: memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES },
});

@ApiTags('Media')
@Controller('media')
export class MediaController {
  constructor(@InjectModel(MediaFile.name) private readonly mediaModel: Model<MediaFileDocument>) {}

  /** Serves an uploaded image. Ids never change content, so it can be cached forever. */
  @Public()
  @Get(':file')
  @ApiOperation({ summary: 'Get an uploaded image (public, cacheable)' })
  async get(@Param('file') file: string, @Req() req: any, @Res() res: any) {
    const id = file.replace(/\.(jpg|png|webp)$/i, '');
    const media = await this.mediaModel.findById(id).select('+data contentType size').exec();
    if (!media) throw new NotFoundException('Image not found');
    const etag = `"${media._id}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('Content-Type', media.contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.headers['if-none-match'] === etag) return res.status(304).end();
    res.setHeader('Content-Length', String(media.size));
    res.end(media.data);
  }
}

@ApiTags('Admin')
@ApiBearerAuth('access-token')
@Roles(UserRole.ADMIN, UserRole.EDITOR)
@Controller('admin/media')
export class AdminMediaController {
  constructor(@InjectModel(MediaFile.name) private readonly mediaModel: Model<MediaFileDocument>) {}

  @Post()
  @ResponseMessage('Image uploaded')
  @ApiOperation({
    summary: `Upload a place photo: JPEG, PNG or WebP, max 4 MB, at least ${MIN_IMAGE_WIDTH}x${MIN_IMAGE_HEIGHT} px. Returns { id, url, width, height } (Admin, Editor)`,
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } })
  @UseInterceptors(IMAGE_INTERCEPTOR)
  async upload(
    @CurrentUser('id') userId: string,
    @UploadedFile() file: Express.Multer.File,
    @Req() req: any,
  ) {
    if (!file?.buffer?.length) throw new BadRequestException('Choose an image file to upload');
    // Check the bytes, not the file name or the browser's content type.
    const info = readImageInfo(file.buffer);
    if (!info) throw new BadRequestException('Only JPEG, PNG and WebP images can be uploaded');
    if (info.width < MIN_IMAGE_WIDTH || info.height < MIN_IMAGE_HEIGHT) {
      throw new BadRequestException(
        `Image is ${info.width}x${info.height} px. Use at least ${MIN_IMAGE_WIDTH}x${MIN_IMAGE_HEIGHT} px so it looks sharp in the app`,
      );
    }
    if (info.width > MAX_IMAGE_SIDE || info.height > MAX_IMAGE_SIDE) {
      throw new BadRequestException(`Image is ${info.width}x${info.height} px. The longest side can be at most ${MAX_IMAGE_SIDE} px`);
    }
    const created = await this.mediaModel.create({
      contentType: info.type,
      size: file.buffer.length,
      width: info.width,
      height: info.height,
      data: file.buffer,
      originalName: file.originalname || null,
      uploadedBy: userId,
    });
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    return {
      id: created._id,
      url: `${proto}://${host}/api/v1/media/${created._id}.${info.ext}`,
      contentType: info.type,
      size: created.size,
      width: info.width,
      height: info.height,
    };
  }
}
