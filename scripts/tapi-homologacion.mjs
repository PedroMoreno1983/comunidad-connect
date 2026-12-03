import { pathToFileURL } from 'node:url';

const authUrl = 'https://login.homo.tapila.cloud/login';
const catalogUrl = 'https://companies.homo.tapila.cloud/services';
const operationUrl = 'https://services.homo.tapila.cloud/operation/';
const requiredKeys = [
  'TAPI_HOMO_CLIENT_USERNAME',
  'TAPI_HOMO_PASSWORD',
  'TAPI_HOMO_LOGIN_API_KEY',
  'TAPI_HOMO_COMPANIES_API_KEY',
];

function required(env, key) {
  const value = env[key];
  if (typeof value !== 'string' || !value.trim()) throw new Error(`Falta ${key}`);
  return value;
}

async function requestJson(transport, url, options, step) {
  let response;
  try {
    response = await transport(url, {
      ...options,
      redirect: 'error',
      signal: AbortSignal.timeout(8_000),
      cache: 'no-store',
    });
  } catch {
    throw new Error(`${step}: no hubo respuesta válida de homologación`);
  }
  if (!response.ok) throw new Error(`${step}: HTTP ${response.status}`);
  try {
    return await response.json();
  } catch {
    throw new Error(`${step}: respuesta inesperada`);
  }
}

function findCompanies(data) {
  // No confundir una forma de respuesta desconocida con cero empresas.
  const companies = Array.isArray(data) ? data : data?.companies;
  if (!Array.isArray(companies)) throw new Error('Catálogo: estructura no reconocida');
  return companies.map((row) => {
    const name = row?.companyName ?? row?.fullName;
    if (typeof row?.companyCode !== 'string' || !row.companyCode ||
        typeof name !== 'string' || !name) {
      throw new Error('Catálogo: empresa sin código o nombre válido');
    }
    return { companyCode: row.companyCode, companyName: name };
  });
}

export async function runTapiHomologacion({
  company,
  externalPaymentId,
  env = process.env,
  transport = fetch,
}) {
  if (typeof company !== 'string' || !/^[\p{L}\p{N} .&'-]{2,60}$/u.test(company.trim())) {
    throw new Error('Indica un nombre de empresa válido, por ejemplo Enel');
  }
  if (externalPaymentId !== undefined &&
      (typeof externalPaymentId !== 'string' || !/^[a-zA-Z0-9_-]{8,80}$/.test(externalPaymentId))) {
    throw new Error('Indica un externalPaymentId de prueba válido');
  }
  const [clientUsername, password, loginKey, companiesKey] =
    requiredKeys.map((key) => required(env, key));
  const servicesKey = externalPaymentId ? required(env, 'TAPI_HOMO_SERVICES_API_KEY') : null;
  const auth = await requestJson(transport, authUrl, {
    method: 'POST',
    headers: { 'x-api-key': loginKey, 'content-type': 'application/json' },
    body: JSON.stringify({ clientUsername, password }),
  }, 'Autenticación');
  if (typeof auth?.accessToken !== 'string' || !auth.accessToken.trim()) {
    throw new Error('Autenticación: no se recibió un token');
  }

  const catalog = new URL(catalogUrl);
  catalog.search = new URLSearchParams({ searchCompany: company.trim(), active: 'true', page: '1', limit: '10' });
  const result = {
    ambiente: 'homologacion',
    empresas: findCompanies(await requestJson(transport, catalog.href, {
      method: 'GET',
      headers: { 'x-api-key': companiesKey, 'x-authorization-token': auth.accessToken },
    }, 'Catálogo')),
  };
  if (!externalPaymentId) return result;

  const operation = new URL(encodeURIComponent(externalPaymentId), operationUrl);
  operation.searchParams.set('type', 'external-payment-id');
  const statusResponse = await requestJson(transport, operation.href, {
    method: 'GET',
    headers: { 'x-api-key': servicesKey, 'x-authorization-token': auth.accessToken },
  }, 'Estado');
  const match = statusResponse?.operation;
  if (match?.externalPaymentId !== externalPaymentId ||
      !['processing', 'confirmed', 'failed'].includes(match.status)) {
    throw new Error('Estado: operación no coincidente o estado desconocido');
  }
  return { ...result, estadoOperacion: match.status };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [company, externalPaymentId, ...extra] = process.argv.slice(2);
    if (extra.length) throw new Error('Uso: node scripts/tapi-homologacion.mjs Empresa [id-prueba]');
    console.log(JSON.stringify(await runTapiHomologacion({ company, externalPaymentId }), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
