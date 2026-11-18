import { Controller, Get, Module } from '@nestjs/common';
import { RequirePermission } from '../../src/scope/permission.decorator.js';

/** Test-only routes: a ledger.view-only probe and a route with no permission declared. */
@Controller('test-probe')
class ProbeController {
  @Get('ledger')
  @RequirePermission('ledger.view')
  ledger(): { ok: true } {
    return { ok: true };
  }

  @Get('undeclared')
  undeclared(): { ok: true } {
    return { ok: true };
  }
}

@Module({ controllers: [ProbeController] })
export class ProbeModule {}
