import { Module } from '@nestjs/common';
import { BrandArtController } from './brand-art.controller.js';
import { HeroArtController } from './hero-art.controller.js';
import { CatalogueController } from './catalogue.controller.js';
import { OffersController } from './offers.controller.js';
import { PhotosController } from './photos.controller.js';
import { PriceLog } from './price-log.js';
import { SearchesController } from './searches.controller.js';
import { WishlistController } from './wishlist.controller.js';

/**
 * The partner catalogue (plan 6): home rails, product list and page with role-gated prices
 * (no price-view limit, Ruling 114), the photos, brand offers and bundles (plan 7), and each
 * person's Wish List (Ruling 400); the person's recent views and search history (Ruling 406);
 * the brands' logos and art (Ruling 423).
 */
@Module({
  controllers: [
    CatalogueController,
    OffersController,
    PhotosController,
    BrandArtController,
    HeroArtController,
    WishlistController,
    SearchesController,
  ],
  providers: [PriceLog],
})
export class CatalogueModule {}
