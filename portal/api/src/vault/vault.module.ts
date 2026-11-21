import { Global, Module } from '@nestjs/common';
import { VaultService } from './vault.service';

@Global()
@Module({
  providers: [
    {
      provide: VaultService,
      useFactory: () => new VaultService(),
    },
  ],
  exports: [VaultService],
})
export class VaultModule {}
