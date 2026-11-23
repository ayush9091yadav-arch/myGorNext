import { Module } from '@nestjs/common';
import { CartController } from './cart.controller.js';
import { OrderIssuesController } from './order-issues.controller.js';
import { OrdersController } from './orders.controller.js';

/** Plan 13: the cart and order requests (404 while ORDERING_ENABLED is false). */
@Module({ controllers: [CartController, OrdersController, OrderIssuesController] })
export class OrdersModule {}
