import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { RacesController, PublicRacesController } from './races.controller';
import { RacesService } from './races.service';

@Module({
  imports: [PrismaModule],
  controllers: [RacesController, PublicRacesController],
  providers: [RacesService],
  exports: [RacesService],
})
export class RacesModule {}
