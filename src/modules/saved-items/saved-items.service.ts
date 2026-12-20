import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { buildPaginationMeta } from '../../common/dto/pagination.dto';
import { isPlacePublic, SavedItemType } from '../../common/enums';
import {
  Destination,
  DestinationDocument,
} from '../../database/schemas/destination.schema';
import { Place, PlaceDocument } from '../../database/schemas/place.schema';
import {
  SavedItem,
  SavedItemDocument,
} from '../../database/schemas/saved-item.schema';
import { SaveItemDto } from './dto/saved-items.dto';

@Injectable()
export class SavedItemsService {
  constructor(
    @InjectModel(SavedItem.name)
    private readonly savedItemModel: Model<SavedItemDocument>,
    @InjectModel(Destination.name)
    private readonly destinationModel: Model<DestinationDocument>,
    @InjectModel(Place.name) private readonly placeModel: Model<PlaceDocument>,
  ) {}

  async list(userId: string, page = 1, limit = 20): Promise<any> {
    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      this.savedItemModel
        .find({ userId })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.savedItemModel.countDocuments({ userId }),
    ]);

    const destIds = items
      .filter((i) => i.itemType === SavedItemType.DESTINATION)
      .map((i) => i.itemId);
    const placeIds = items
      .filter((i) => i.itemType === SavedItemType.PLACE)
      .map((i) => i.itemId);

    const [dests, places] = await Promise.all([
      destIds.length
        ? this.destinationModel.find({ _id: { $in: destIds } }).exec()
        : [],
      placeIds.length
        ? this.placeModel.find({ _id: { $in: placeIds } }).exec()
        : [],
    ]);

    const destMap = new Map<string, any>(
      dests.map((d): [string, any] => [d._id, d.toJSON()]),
    );
    const placeMap = new Map<string, any>(
      places.map((p): [string, any] => [p._id, p.toJSON()]),
    );

    const enriched = items.map((item) => ({
      ...item.toJSON(),
      details:
        item.itemType === SavedItemType.DESTINATION
          ? destMap.get(item.itemId) || null
          : placeMap.get(item.itemId) || null,
    }));

    return {
      data: enriched,
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async save(userId: string, dto: SaveItemDto) {
    if (dto.itemType === SavedItemType.DESTINATION) {
      const dest = await this.destinationModel.findById(dto.itemId).exec();
      if (!dest) throw new NotFoundException('Destination not found');
    } else {
      const place = await this.placeModel.findById(dto.itemId).exec();
      if (!isPlacePublic(place)) throw new NotFoundException('Place not found');
    }

    const existing = await this.savedItemModel
      .findOne({ userId, itemType: dto.itemType, itemId: dto.itemId })
      .exec();
    if (existing) {
      throw new ConflictException('Item is already saved');
    }

    const created = await this.savedItemModel.create({
      userId,
      itemType: dto.itemType,
      itemId: dto.itemId,
    });
    return created.toJSON();
  }

  async remove(userId: string, savedItemId: string) {
    const deleted = await this.savedItemModel
      .findOneAndDelete({ _id: savedItemId, userId })
      .exec();
    if (!deleted) {
      throw new NotFoundException('Saved item not found');
    }
    return null;
  }
}
