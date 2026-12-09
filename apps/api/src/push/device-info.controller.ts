import { DeviceInfoBody } from '@mygronext/shared';
import { BadRequestException, Body, Controller, HttpCode, Inject, Put } from '@nestjs/common';
import { CurrentSession } from '../auth/session.guard.js';
import type { SessionData } from '../auth/session.store.js';
import { Infra } from '../infra.js';
import { RequirePermission } from '../scope/permission.decorator.js';

/** A report that changed nothing is not written again for this long (the app reports on every open). */
const REWRITE_AFTER = '1 hour';

/**
 * Device info (push reach, owner 08-12-2026): the app says on start and when it comes to the front
 * which build it is and what the phone's notification state is; the API keeps the latest values
 * per trusted device for the staff report (admin `devices:report`). A separate small route rather
 * than a header on every request: a header on every request would cost a database write per
 * call, and a body can carry the push permission (which needs an async system call) and be
 * validated as one object. Not gated by "push offered": the point is to learn about phones that
 * cannot get push. App (bearer) sessions only; the values are never trusted for access or sends.
 */
@Controller('device-info')
export class DeviceInfoController {
  constructor(@Inject(Infra) private readonly infra: Infra) {}

  @Put()
  @RequirePermission('notifications.view')
  @HttpCode(204)
  async put(@CurrentSession() s: SessionData, @Body() raw: unknown): Promise<void> {
    const parsed = DeviceInfoBody.safeParse(raw);
    if (!parsed.success || s.transport !== 'bearer')
      throw new BadRequestException({ code: 'bad_request', message: 'Invalid request' });
    const b = parsed.data;
    // The device must be this person's own (the SELECT), the row is the session's device only.
    await this.infra.authPool.query(
      `INSERT INTO auth.device_info
         (device_id, app_version, build, update_id, runtime_version, os, os_version,
          push_capable, push_permission, maker, model)
       SELECT d.id, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12
         FROM auth.trusted_device d WHERE d.id = $1 AND d.person_id = $2
       ON CONFLICT (device_id) DO UPDATE SET
         app_version = EXCLUDED.app_version, build = EXCLUDED.build,
         update_id = EXCLUDED.update_id, runtime_version = EXCLUDED.runtime_version,
         os = EXCLUDED.os, os_version = EXCLUDED.os_version,
         push_capable = EXCLUDED.push_capable, push_permission = EXCLUDED.push_permission,
         maker = EXCLUDED.maker, model = EXCLUDED.model,
         reported_at = now()
       WHERE (auth.device_info.app_version, auth.device_info.build, auth.device_info.update_id,
              auth.device_info.runtime_version, auth.device_info.os, auth.device_info.os_version,
              auth.device_info.push_capable, auth.device_info.push_permission,
              auth.device_info.maker, auth.device_info.model)
             IS DISTINCT FROM
             (EXCLUDED.app_version, EXCLUDED.build, EXCLUDED.update_id, EXCLUDED.runtime_version,
              EXCLUDED.os, EXCLUDED.os_version, EXCLUDED.push_capable, EXCLUDED.push_permission,
              EXCLUDED.maker, EXCLUDED.model)
          OR auth.device_info.reported_at < now() - interval '${REWRITE_AFTER}'`,
      [
        s.deviceId,
        s.personId,
        b.appVersion,
        b.build,
        b.updateId,
        b.runtimeVersion,
        b.os,
        b.osVersion,
        b.pushCapable,
        b.pushPermission,
        b.maker ?? null,
        b.model ?? null,
      ],
    );
  }
}
