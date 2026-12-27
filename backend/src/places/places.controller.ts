import {
  BadRequestException, Body, Controller, Delete, Get, HttpCode, HttpStatus, NotFoundException, Param, Patch, Post, Put, Query,
  UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiExcludeController, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { PlacesService } from './places.service';
import { PublicService } from '../public/public.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';

const num = (v?: string) => (v === undefined || v === '' ? undefined : Number(v));
const point = (lat?: string, lon?: string) => {
  const [a, b] = [num(lat), num(lon)];
  return Number.isFinite(a) && Number.isFinite(b) ? { lat: a!, lon: b! } : undefined;
};

/** Places of the city for the buyers' app and the site (LIE-01 to LIE-05, LIE-10), behind PLACES_ENABLED */
@ApiTags('Places')
@Controller('places')
export class PlacesController {
  constructor(private readonly places: PlacesService, private readonly publicService: PublicService) {}

  private guard() {
    if (!PlacesService.enabled()) throw new NotFoundException('Bientôt disponible');
  }

  @Get()
  @ApiOperation({ summary: 'Visible places around a point (or the centre of a commune), nearest first' })
  list(
    @Query('lat') lat?: string, @Query('lon') lon?: string, @Query('commune') commune?: string,
    @Query('category') category?: string, @Query('radius') radius?: string, @Query('openNow') openNow?: string,
    @Query('cursor') cursor?: string, @Query('limit') limit?: string,
  ) {
    this.guard();
    return this.places.list({
      lat: num(lat), lon: num(lon), commune, category, radius: num(radius), openNow: openNow === 'true',
      cursor, limit: num(limit),
    });
  }

  @Get('meta')
  @ApiOperation({ summary: 'Categories, distances, communes and data sources (attributions)' })
  meta() {
    this.guard();
    return this.places.meta();
  }

  @Get('map')
  @ApiOperation({ summary: 'Places of a map area, grouped when zoomed out' })
  map(
    @Query('south') south: string, @Query('west') west: string, @Query('north') north: string, @Query('east') east: string,
    @Query('zoom') zoom?: string, @Query('category') category?: string,
  ) {
    this.guard();
    return this.places.map({ south: Number(south), west: Number(west), north: Number(north), east: Number(east), zoom: Number(zoom), category });
  }

  @Get('search')
  @ApiOperation({ summary: 'Places and events by name, tolerant of typos and accents' })
  async search(@Query('q') q: string, @Query('lat') lat?: string, @Query('lon') lon?: string) {
    this.guard();
    const [places, events] = await Promise.all([
      this.places.searchPlaces(q, 10, point(lat, lon)),
      (q ?? '').trim().length >= 2 ? this.publicService.listEvents(1, 10, q.trim()).then((r) => r.data) : Promise.resolve([]),
    ]);
    return { places, events };
  }

  @Get(':id')
  @ApiOperation({ summary: 'A place\'s page (stored data only) and its upcoming events' })
  get(@Param('id') id: string, @Query('lat') lat?: string, @Query('lon') lon?: string) {
    this.guard();
    return this.places.get(id, point(lat, lon));
  }
}

/** Back-office of the places: hide, correct, imports (BO-04), categories (BO-05) */
@ApiExcludeController()
@Controller('admin/places')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.SUPER_ADMIN, Role.ADMIN)
export class PlacesAdminController {
  constructor(private readonly places: PlacesService) {}

  @Get()
  list(
    @Query('search') search?: string, @Query('status') status?: string, @Query('category') category?: string,
    @Query('commune') commune?: string, @Query('page') page?: string, @Query('limit') limit?: string,
  ) {
    return this.places.adminList({ search, status, category, commune, page: num(page), limit: num(limit) });
  }

  @Get('imports')
  imports() {
    return this.places.imports();
  }

  @Post('imports/:id/publish')
  @HttpCode(HttpStatus.OK)
  publish(@Param('id') id: string, @CurrentUser() user: any) {
    return this.places.publish(id, user);
  }

  @Post('imports/:id/rollback')
  @HttpCode(HttpStatus.OK)
  rollback(@Param('id') id: string, @CurrentUser() user: any) {
    return this.places.rollback(id, user);
  }

  @Get('categories')
  categories() {
    return this.places.categories();
  }

  @Put('categories')
  setCategory(@Body() body: { source: string; sourceCategory: string; zayaCategory: string | null }, @CurrentUser() user: any) {
    return this.places.setCategory(body, user);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() body: Record<string, any>, @CurrentUser() user: any) {
    return this.places.update(id, body, user);
  }

  @Post(':id/photo')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(FileInterceptor('photo', { limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  setPhoto(@Param('id') id: string, @UploadedFile() file: Express.Multer.File, @CurrentUser() user: any) {
    if (!file) throw new BadRequestException('Aucune image reçue');
    return this.places.setPhoto(id, file, user);
  }

  @Delete(':id/photo')
  removePhoto(@Param('id') id: string, @CurrentUser() user: any) {
    return this.places.removePhoto(id, user);
  }

  @Post(':id/hide')
  @HttpCode(HttpStatus.OK)
  hide(@Param('id') id: string, @Body('reason') reason: string, @CurrentUser() user: any) {
    return this.places.hide(id, reason, user);
  }

  @Post(':id/show')
  @HttpCode(HttpStatus.OK)
  show(@Param('id') id: string, @CurrentUser() user: any) {
    return this.places.show(id, user);
  }
}
