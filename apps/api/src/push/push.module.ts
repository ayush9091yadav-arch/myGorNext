import { Module } from '@nestjs/common';
import { PushController } from './push.controller.js';

/** Plan 15: push on this device (PushRepo and PushOfferService are global, in AppModule). */
@Module({ controllers: [PushController] })
export class PushModule {}
