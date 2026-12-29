import { Global, Module } from '@nestjs/common';
import { GrantsModule } from '../grants/grants.module';
import { AlcanceService } from './alcance.service';

@Global()
@Module({ imports: [GrantsModule], providers: [AlcanceService], exports: [AlcanceService] })
export class AlcanceModule {}
