import assert from 'node:assert/strict';
import Module from 'node:module';
import { NextRequest } from 'next/server';

async function main() {
  let serviceCalls = 0;
  let sessionChecks = 0;
  const loader = Module as unknown as {
    _load: (name: string, ...args: unknown[]) => unknown;
  };
  const originalLoad = loader._load;
  const originalSecret = process.env.RECEIVABLE_CRON_SECRET;

  loader._load = function (name, ...args) {
    if (name === '@/lib/auth') {
      return {
        SESSION_COOKIE: 'ams_session',
        verifySessionToken: async () => {
          sessionChecks++;
          throw new Error('The public cron endpoint must not inspect a session.');
        },
      };
    }
    if (name === '@/lib/permissionResolver') {
      return {
        resolveUserPermissionsMap: async () => {
          throw new Error('The public cron endpoint must not resolve user permissions.');
        },
      };
    }
    if (name === '@/lib/routePermissions') {
      return {
        canAccessRoute: () => {
          throw new Error('The public cron endpoint must not check page permissions.');
        },
        permissionLanding: () => '/home',
      };
    }
    if (name === '@/lib/prisma') {
      return {
        prisma: new Proxy({}, {
          get() {
            throw new Error('Cron auth test must not access Prisma.');
          },
        }),
      };
    }
    if (name === '@/lib/weeklyReceivableReminder') {
      return {
        runWeeklyReceivableReminders: async () => {
          serviceCalls++;
          return { created: 2, skipped: false, ambiguous: 1 };
        },
      };
    }
    return originalLoad.call(this, name, ...args);
  };

  try {
    const [{ middleware }, route] = await Promise.all([
      import('../src/middleware'),
      import('../src/app/api/cron/weekly-receivables/route'),
    ]);
    const url = 'https://fixture.invalid/api/cron/weekly-receivables';
    const request = (authorization?: string) => new NextRequest(url, {
      method: 'POST',
      headers: authorization ? { authorization } : undefined,
    });

    const middlewareResponse = await middleware(request());
    assert.equal(middlewareResponse.status, 200);
    assert.equal(middlewareResponse.headers.get('x-middleware-next'), '1');
    assert.equal(sessionChecks, 0);

    process.env.RECEIVABLE_CRON_SECRET = 'weekly-ar-fixture-secret-at-least-32-bytes';
    assert.equal((await route.POST(request())).status, 401);
    assert.equal((await route.POST(request('Bearer wrong-secret'))).status, 401);
    assert.equal(serviceCalls, 0);

    const success = await route.POST(request(`Bearer ${process.env.RECEIVABLE_CRON_SECRET}`));
    assert.equal(success.status, 200);
    assert.deepEqual(await success.json(), {
      ok: true,
      created: 2,
      skipped: false,
      ambiguous: 1,
    });
    assert.equal(serviceCalls, 1);

    delete process.env.RECEIVABLE_CRON_SECRET;
    assert.equal((await route.POST(request())).status, 503);
    assert.equal(serviceCalls, 1);

    console.log('PASS weekly receivable cron auth: middleware public boundary, missing/wrong/correct bearer secret and unconfigured service. Mock service/session/database; no notifications sent.');
  } finally {
    loader._load = originalLoad;
    if (originalSecret === undefined) delete process.env.RECEIVABLE_CRON_SECRET;
    else process.env.RECEIVABLE_CRON_SECRET = originalSecret;
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
