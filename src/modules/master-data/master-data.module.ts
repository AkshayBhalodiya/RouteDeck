import { Global, Module } from '@nestjs/common';
import { AuditService } from '../admin/audit.service';
import { AdminMasterDataController } from './master-data.controller';
import { MasterDataService } from './master-data.service';

/** Place master lists (categories, tags, facilities). Global: places, import and meta all use it. */
@Global()
@Module({
  controllers: [AdminMasterDataController],
  providers: [MasterDataService, AuditService],
  exports: [MasterDataService],
})
export class MasterDataModule {}
