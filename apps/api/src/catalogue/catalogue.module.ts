import { Module } from '@nestjs/common';
import { CatalogueController } from './catalogue.controller.js';
import { PhotosController } from './photos.controller.js';
import { PriceBudget } from './price-budget.js';

/**
 * The partner catalogue (plan 6): home rails, product list and page with role-gated prices
 * under a per-firm price budget, and the photos.
 */
@Module({
  controllers: [CatalogueController, PhotosController],
  providers: [PriceBudget],
})
export class CatalogueModule {}
