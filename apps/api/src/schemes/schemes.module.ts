import { Module } from '@nestjs/common';
import { SchemesController } from './schemes.controller.js';

/** GroNext Schemes: the partner reads of the Sales Connect schemes feed (docs/schemes-contract.md). */
@Module({ controllers: [SchemesController] })
export class SchemesModule {}
