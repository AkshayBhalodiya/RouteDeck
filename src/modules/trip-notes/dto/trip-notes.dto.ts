import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { NoteVisibility } from '../../../common/enums';

export class CreateTripNoteDto {
  @ApiProperty({ example: 'Packing checklist' })
  @IsString()
  @IsNotEmpty()
  title: string;

  @ApiProperty({ example: 'Carry sunscreen and comfortable shoes.' })
  @IsString()
  @IsNotEmpty()
  content: string;

  @ApiPropertyOptional({ enum: NoteVisibility, default: NoteVisibility.SHARED })
  @IsOptional()
  @IsEnum(NoteVisibility)
  visibility?: NoteVisibility = NoteVisibility.SHARED;
}

export class UpdateTripNoteDto extends PartialType(CreateTripNoteDto) {}
