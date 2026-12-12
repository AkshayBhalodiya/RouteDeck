import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { NoteVisibility, TripRole } from '../../common/enums';
import {
  TripNote,
  TripNoteDocument,
} from '../../database/schemas/trip-note.schema';
import { TripAccessService } from '../trips/trip-access.service';
import { CreateTripNoteDto, UpdateTripNoteDto } from './dto/trip-notes.dto';

@Injectable()
export class TripNotesService {
  constructor(
    @InjectModel(TripNote.name)
    private readonly noteModel: Model<TripNoteDocument>,
    private readonly tripAccess: TripAccessService,
  ) {}

  async list(userId: string, tripId: string) {
    await this.tripAccess.assertTripAccess(tripId, userId);

    const notes = await this.noteModel
      .find({
        tripId,
        $or: [
          { visibility: NoteVisibility.SHARED },
          { visibility: NoteVisibility.PRIVATE, authorId: userId },
        ],
      })
      .sort({ createdAt: -1 })
      .exec();

    return notes.map((n) => n.toJSON());
  }

  async create(userId: string, tripId: string, dto: CreateTripNoteDto) {
    await this.tripAccess.assertTripAccess(tripId, userId, [
      TripRole.OWNER,
      TripRole.EDITOR,
    ]);

    const note = await this.noteModel.create({
      tripId,
      authorId: userId,
      title: dto.title.trim(),
      content: dto.content,
      visibility: dto.visibility || NoteVisibility.SHARED,
    });

    return note.toJSON();
  }

  async update(
    userId: string,
    tripId: string,
    noteId: string,
    dto: UpdateTripNoteDto,
  ) {
    const { member } = await this.tripAccess.assertTripAccess(tripId, userId, [
      TripRole.OWNER,
      TripRole.EDITOR,
    ]);

    const note = await this.noteModel
      .findOne({ _id: noteId, tripId })
      .exec();
    if (!note) {
      throw new NotFoundException('Note not found');
    }
    if (
      note.visibility === NoteVisibility.PRIVATE &&
      note.authorId !== userId
    ) {
      throw new ForbiddenException('You cannot edit another user private note');
    }
    if (note.authorId !== userId && member.role !== TripRole.OWNER) {
      throw new ForbiddenException('Only the author or trip owner can edit this note');
    }

    if (dto.title !== undefined) note.title = dto.title.trim();
    if (dto.content !== undefined) note.content = dto.content;
    if (dto.visibility !== undefined) note.visibility = dto.visibility;

    await note.save();
    return note.toJSON();
  }

  async remove(userId: string, tripId: string, noteId: string) {
    const { member } = await this.tripAccess.assertTripAccess(tripId, userId, [
      TripRole.OWNER,
      TripRole.EDITOR,
    ]);

    const note = await this.noteModel
      .findOne({ _id: noteId, tripId })
      .exec();
    if (!note) {
      throw new NotFoundException('Note not found');
    }
    if (
      note.visibility === NoteVisibility.PRIVATE &&
      note.authorId !== userId
    ) {
      throw new ForbiddenException('You cannot delete another user private note');
    }
    if (note.authorId !== userId && member.role !== TripRole.OWNER) {
      throw new ForbiddenException('Only the author or trip owner can delete this note');
    }

    await this.noteModel.deleteOne({ _id: noteId });
    return null;
  }
}
