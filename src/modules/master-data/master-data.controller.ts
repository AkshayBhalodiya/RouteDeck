import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, ResponseMessage, Roles } from '../../common/decorators';
import { UserRole } from '../../common/enums';
import { AuditService } from '../admin/audit.service';
import {
  CreateMasterDataDto,
  ListMasterDataQueryDto,
  UpdateMasterDataDto,
} from './dto/master-data.dto';
import { MasterDataService } from './master-data.service';

@ApiTags('Admin')
@ApiBearerAuth('access-token')
@Roles(UserRole.ADMIN)
@Controller('admin/master-data')
export class AdminMasterDataController {
  constructor(
    private readonly masterData: MasterDataService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @Roles(UserRole.ADMIN, UserRole.EDITOR)
  @ResponseMessage('Master data retrieved successfully')
  @ApiOperation({
    summary: 'Categories, tags and facilities, including inactive ones; withUsage=true adds usageCount (Admin, Editor)',
  })
  list(@Query() query: ListMasterDataQueryDto) {
    return this.masterData.list(query.kind, !!query.withUsage);
  }

  @Post()
  @ResponseMessage('Master data item created')
  @ApiOperation({ summary: 'Add a category, tag or facility (Admin only)' })
  async create(@CurrentUser('id') actorId: string, @Body() dto: CreateMasterDataDto) {
    const item: any = await this.masterData.create(dto);
    await this.audit.log({
      actorId,
      action: 'MASTER_DATA_CREATED',
      targetType: 'MASTER_DATA',
      targetId: item.id,
      targetLabel: `${item.kind}: ${item.label}`,
      details: { kind: item.kind, value: item.value, icon: item.icon, active: item.active },
    });
    return item;
  }

  @Put(':id')
  @ResponseMessage('Master data item updated')
  @ApiOperation({ summary: 'Change label, icon, active or sort order. The value code cannot change (Admin only)' })
  async update(
    @CurrentUser('id') actorId: string,
    @Param('id') id: string,
    @Body() dto: UpdateMasterDataDto,
  ) {
    const { item, changes } = await this.masterData.update(id, dto);
    if (changes.length) {
      await this.audit.log({
        actorId,
        action: 'MASTER_DATA_UPDATED',
        targetType: 'MASTER_DATA',
        targetId: id,
        targetLabel: `${(item as any).kind}: ${(item as any).label}`,
        changes,
      });
    }
    return item;
  }

  @Delete(':id')
  @ResponseMessage('Master data item deleted')
  @ApiOperation({ summary: 'Delete a value that no place uses; otherwise turn it off (Admin only)' })
  async remove(@CurrentUser('id') actorId: string, @Param('id') id: string) {
    const res = await this.masterData.remove(id);
    await this.audit.log({
      actorId,
      action: 'MASTER_DATA_DELETED',
      targetType: 'MASTER_DATA',
      targetId: id,
      targetLabel: `${res.kind}: ${res.label}`,
      details: { value: res.value },
    });
    return { id, deleted: true };
  }
}
