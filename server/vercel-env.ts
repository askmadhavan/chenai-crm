// Runtime environment for the Vercel demo. Values set in the Vercel dashboard take precedence.
process.env.CRM_DEMO ??= '1';                      // demo mode: seeded data, signed sessions, no password changes
process.env.CRM_DATA_DIR ??= '/tmp/earendil-crm';  // the only writable path in a Vercel Function
process.env.CRM_DISABLE_SCHEDULER = '1';           // no background timers in serverless functions
process.env.CRM_TRUST_PROXY ??= '1';               // real client IP from Vercel's proxy (login rate limiting, audit log)
process.env.NODE_ENV ??= 'production';             // secure cookies
