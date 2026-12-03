/** The two upstream clients, built once from env. Each logs one line per call (never a payload or a key). */
import { Global, Logger, Module } from '@nestjs/common';
import { env } from './config/env.js';
import { MoodleClient } from './moodle/moodle-client.js';
import { OdooClient } from './odoo/odoo-client.js';

const odooLog = new Logger('odoo');

@Global()
@Module({
  providers: [
    {
      provide: OdooClient,
      useFactory: () => {
        const e = env();
        return new OdooClient({
          url: e.ODOO_URL, publicKey: e.ODOO_PUBLIC_KEY, secretKey: e.ODOO_SECRET_KEY,
          onCall: (l) => (l.outcome === 'transport' ? odooLog.warn(l) : odooLog.log(l)),
        });
      },
    },
    { provide: MoodleClient, useFactory: () => new MoodleClient({ url: env().MOODLE_URL, service: env().MOODLE_SERVICE }) },
  ],
  exports: [OdooClient, MoodleClient],
})
export class UpstreamModule {}
