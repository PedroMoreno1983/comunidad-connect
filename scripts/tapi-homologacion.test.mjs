import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runTapiHomologacion } from './tapi-homologacion.mjs';

const env = {
  TAPI_HOMO_CLIENT_USERNAME: 'fixture',
  TAPI_HOMO_PASSWORD: 'mock-secret',
  TAPI_HOMO_LOGIN_API_KEY: 'mock-login',
  TAPI_HOMO_COMPANIES_API_KEY: 'mock-companies',
  TAPI_HOMO_SERVICES_API_KEY: 'mock-services',
};

function mock(...bodies) {
  const calls = [];
  const transport = async (url, options) => {
    calls.push([new URL(url), options]);
    const body = bodies.shift();
    assert.ok(body);
    return new Response(JSON.stringify(body), { status: 200 });
  };
  return { calls, transport };
}

test('fails closed without all homologation credentials', async () => {
  const { calls, transport } = mock();
  await assert.rejects(runTapiHomologacion({ company: 'Enel', env: {}, transport }), /Falta TAPI_HOMO/);
  assert.equal(calls.length, 0);
});

test('only authenticates and reads test catalog and optional status, without PII or payment', async () => {
  const { calls, transport } = mock(
    { accessToken: 'private-token' },
    { companies: [{ companyName: 'Empresa simulada', companyCode: 'FAKE', user: 'ignored' }] },
    { operation: { externalPaymentId: 'test-0001', status: 'processing', additionalData: { ignored: true } } },
  );
  const result = await runTapiHomologacion({ company: 'Enel', externalPaymentId: 'test-0001', env, transport });
  assert.deepEqual(result, {
    ambiente: 'homologacion',
    empresas: [{ companyName: 'Empresa simulada', companyCode: 'FAKE' }],
    estadoOperacion: 'processing',
  });
  assert.deepEqual(calls.map(([url, opts]) => [url.host, url.pathname, opts.method, opts.redirect]), [
    ['login.homo.tapila.cloud', '/login', 'POST', 'error'],
    ['companies.homo.tapila.cloud', '/services', 'GET', 'error'],
    ['services.homo.tapila.cloud', '/operation/test-0001', 'GET', 'error'],
  ]);
  assert.equal(calls[1][0].searchParams.get('searchCompany'), 'Enel');
  assert.equal(calls[2][0].searchParams.get('type'), 'external-payment-id');
  assert.equal(calls[1][1].headers['x-api-key'], env.TAPI_HOMO_COMPANIES_API_KEY);
  assert.equal(calls[2][1].headers['x-api-key'], env.TAPI_HOMO_SERVICES_API_KEY);
  assert.ok(calls.slice(1).every(([, opts]) => opts.body === undefined));
});

test('never trusts a status from a different operation', async () => {
  const { transport } = mock(
    { accessToken: 'private-token' }, [],
    { operation: { externalPaymentId: 'different-0001', status: 'confirmed' } },
  );
  await assert.rejects(runTapiHomologacion({ company: 'Enel', externalPaymentId: 'test-0001', env, transport }), /no coincidente/);
});

test('does not report a malformed catalog as unavailable', async () => {
  const { transport } = mock({ accessToken: 'private-token' }, { unexpected: [] });
  await assert.rejects(runTapiHomologacion({ company: 'Enel', env, transport }), /estructura no reconocida/);
});

test('missing operation ID skips status calls; empty known shape means no matches on page', async () => {
  const { calls, transport } = mock({ accessToken: 'private-token' }, []);
  const result = await runTapiHomologacion({ company: 'Enel', env, transport });
  assert.deepEqual(result.empresas, []);
  assert.equal(calls.length, 2);
});
