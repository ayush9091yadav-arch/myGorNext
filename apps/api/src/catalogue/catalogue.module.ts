import { Module } from '@nestjs/common';
import { CatalogueController } from './catalogue.controller.js';
import { OffersController } from './offers.controller.js';
import { PhotosController } from './photos.controller.js';
import { PriceLog } from './price-log.js';
import { SearchesController } from './searches.controller.js';

/**
 * The partner catalogue (plan 6): home rails, product list and page with role-gated prices
 * (no price-view limit, Ruling 114), the photos, and brand offers and bundles (plan 7); the
 * person's recent views and search history (Ruling 406).
 */
@Module({
  controllers: [CatalogueController, OffersController, PhotosController, SearchesController],
  providers: [PriceLog],
})
export class CatalogueModule {}
