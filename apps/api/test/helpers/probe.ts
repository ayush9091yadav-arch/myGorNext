import { Controller, Get, Module, Post, Req } from '@nestjs/common';
import { RequirePermission } from '../../src/scope/permission.decorator.js';

/** How many times the probe write handler actually ran (CSRF tests assert it never moves). */
export let probeWrites = 0;
/** Security review 30-11: whether the last probe write request kept its raw body bytes. */
export let probeRawBody: boolean | null = null;

/**
 * Test-only routes: a receipts.view-only probe (Owner, Accounts; was ledger.view, Ruling 399), a route with no permission declared, and a
 * real state-changing POST handler.
 */
@Controller('test-probe')
class ProbeController {
  @Post('write')
  @RequirePermission('credit.view')
  write(@Req() req: { rawBody?: unknown }): { ok: true } {
    probeWrites++;
    probeRawBody = req.rawBody !== undefined;
    return { ok: true };
  }

  @Get('receipts')
  @RequirePermission('receipts.view')
  receipts(): { ok: true } {
    return { ok: true };
  }

  @Get('undeclared')
  undeclared(): { ok: true } {
    return { ok: true };
  }
}

@Module({ controllers: [ProbeController] })
export class ProbeModule {}
