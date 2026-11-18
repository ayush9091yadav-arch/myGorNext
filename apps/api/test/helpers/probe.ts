import { Controller, Get, Module, Post } from '@nestjs/common';
import { RequirePermission } from '../../src/scope/permission.decorator.js';

/** How many times the probe write handler actually ran (CSRF tests assert it never moves). */
export let probeWrites = 0;

/**
 * Test-only routes: a ledger.view-only probe, a route with no permission declared, and a
 * real state-changing POST handler.
 */
@Controller('test-probe')
class ProbeController {
  @Post('write')
  @RequirePermission('credit.view')
  write(): { ok: true } {
    probeWrites++;
    return { ok: true };
  }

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
