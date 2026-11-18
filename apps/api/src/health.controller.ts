import { Controller, Get, HttpCode, Inject, ServiceUnavailableException } from '@nestjs/common';
import { Infra } from './infra.js';
import { Public } from './scope/permission.decorator.js';

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: NodeJS.Timeout;
  const timeout = new Promise<never>((_, rej) => {
    t = setTimeout(() => rej(new Error('timeout')), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(t));
}

@Public()
@Controller()
export class HealthController {
  constructor(@Inject(Infra) private readonly infra: Infra) {}

  @Get('health')
  health(): { status: 'ok' } {
    return { status: 'ok' };
  }

  @Get('ready')
  @HttpCode(200)
  async ready(): Promise<{ status: 'ready' }> {
    const checks = await Promise.allSettled([
      withTimeout(this.infra.apiPool.query('SELECT 1'), 2000),
      withTimeout(this.infra.authPool.query('SELECT 1'), 2000),
      withTimeout(
        (async () => {
          if (this.infra.redis.status === 'wait') await this.infra.redis.connect();
          if ((await this.infra.redis.ping()) !== 'PONG') throw new Error('bad ping');
        })(),
        2000,
      ),
    ]);
    if (checks.some((c) => c.status === 'rejected')) {
      throw new ServiceUnavailableException({
        code: 'not_ready',
        message: 'Dependencies unavailable',
      });
    }
    return { status: 'ready' };
  }
}
