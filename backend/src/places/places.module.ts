import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { PublicModule } from '../public/public.module';
import { StorageModule } from '../storage/storage.module';
import { PlacesAdminController, PlacesController } from './places.controller';
import { PlacesService } from './places.service';

@Module({
  imports: [PrismaModule, PublicModule, StorageModule],
  controllers: [PlacesController, PlacesAdminController],
  providers: [PlacesService],
})
export class PlacesModule {}
