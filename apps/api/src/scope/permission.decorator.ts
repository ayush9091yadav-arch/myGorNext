import type { Permission } from '@mygronext/shared';
import { SetMetadata } from '@nestjs/common';

export const PUBLIC_KEY = 'mygronext:public';
export const PERMISSION_KEY = 'mygronext:permission';

/** Route (or controller) needs no session. */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(PUBLIC_KEY, true);

/** Session role must grant `p`, else 403 forbidden. Non-public routes without it are denied. */
export const RequirePermission = (p: Permission): MethodDecorator & ClassDecorator =>
  SetMetadata(PERMISSION_KEY, p);
