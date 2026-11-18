import { z } from 'zod';

export const DocType = z.enum(['IN', 'CN', 'GR', 'RCT', 'JE', 'PS', 'DT']);
export type DocType = z.infer<typeof DocType>;
