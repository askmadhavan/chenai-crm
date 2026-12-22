// Demo data for evaluating the CRM: `npm run seed` (refuses to run on a database that already has clients).
process.env.CRM_DISABLE_SCHEDULER = '1';
import { get } from './db.ts';
import { bootstrap } from './bootstrap.ts';
import { seedDemo } from './demo-seed.ts';

bootstrap();
if (get('SELECT 1 FROM clients LIMIT 1') && !process.argv.includes('--force')) {
  console.log('Database already has clients — demo seed skipped (use --force to add anyway).');
  process.exit(0);
}
const n = seedDemo();
console.log(`Demo data loaded: ${n.clients} clients, ${n.tasks} tasks, ${n.leads} leads. Staff logins: <firstname>@earendil.local / Welcome123`);
