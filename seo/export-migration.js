#!/usr/bin/env node
/**
/**
 * Academix Full Migration Exporter (Zero Dependencies)
 *
 * Exports:
 *   1. Firebase Authentication accounts (including passwordHash, salt, providers, UIDs)
 *      and project password hashConfig (algorithm, signerKey, saltSeparator, rounds, memoryCost)
 *      when using a Firebase Service Account JSON (--service-account, FIREBASE_SERVICE_ACCOUNT,
 *      or GOOGLE_APPLICATION_CREDENTIALS).
 *   2. All 10 Cloud Firestore collections:
 *      users, years, branches, subjects, documents, contributors,
 *      contributions, ads, activity, settings.
 *
 * Usage:
 *   node seo/export-migration.js --service-account path/to/service-account.json
 *   node seo/export-migration.js --email admin@example.com --password "..."
 *
 * Output folder (gitignored): ./migration-export/
 */

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT_DIR = path.resolve(__dirname, '..');
const FIRESTORE_COLLECTIONS = [
  'users',
  'years',
  'branches',
  'subjects',
  'documents',
  'contributors',
  'contributions',
  'ads',
  'activity',
  'settings',
];

function parseArgs(argv) {
  const args = {
    out: path.join(ROOT_DIR, 'migration-export'),
    serviceAccount: '',
    email: process.env.FIREBASE_ADMIN_EMAIL || process.env.FIREBASE_SEO_EMAIL || '',
    password: process.env.FIREBASE_ADMIN_PASSWORD || process.env.FIREBASE_SEO_PASSWORD || '',
    authOnly: false,
    firestoreOnly: false,
    help: false,
  };
  for (let i = 2; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--out' && argv[i + 1]) args.out = path.resolve(argv[++i]);
    else if (flag === '--service-account' && argv[i + 1]) args.serviceAccount = path.resolve(argv[++i]);
    else if (flag === '--email' && argv[i + 1]) args.email = argv[++i];
    else if (flag === '--password' && argv[i + 1]) args.password = argv[++i];
    else if (flag === '--auth-only') args.authOnly = true;
    else if (flag === '--firestore-only') args.firestoreOnly = true;
    else if (flag === '--help' || flag === '-h') args.help = true;
  }
  return args;
}

function readFirebaseWebConfig() {
  const configPath = path.join(ROOT_DIR, 'firebase.config.js');
  if (!fs.existsSync(configPath)) return {};
  const raw = fs.readFileSync(configPath, 'utf8');
  const apiKeyMatch = raw.match(/apiKey\s*:\s*["']([^"']+)["']/);
  const projectIdMatch = raw.match(/projectId\s*:\s*["']([^"']+)["']/);
  return {
    apiKey: apiKeyMatch ? apiKeyMatch[1] : '',
    projectId: projectIdMatch ? projectIdMatch[1] : 'academix-a4755',
  };
}

function loadServiceAccount(explicitPath) {
  const candidates = [
    explicitPath,
    process.env.GOOGLE_APPLICATION_CREDENTIALS || '',
  ].filter(Boolean);

  if (process.env.FIREBASE_SERVICE_ACCOUNT) {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT.trim();
    if (raw.startsWith('{')) return JSON.parse(raw);
    candidates.unshift(path.resolve(raw));
  }

  for (const p of candidates) {
    if (fs.existsSync(p)) {
      return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
    }
  }
  return null;
}

function base64Url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

async function getServiceAccountAccessToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64Url(
    JSON.stringify({
      iss: sa.client_email,
      scope: [
        'https://www.googleapis.com/auth/cloud-platform',
        'https://www.googleapis.com/auth/datastore',
        'https://www.googleapis.com/auth/identitytoolkit',
        'https://www.googleapis.com/auth/firebase',
      ].join(' '),
      aud: sa.token_uri || 'https://oauth2.googleapis.com/token',
      exp: now + 3600,
      iat: now,
    })
  );

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${payload}`);
  const signature = base64Url(signer.sign(sa.private_key));
  const assertion = `${header}.${payload}.${signature}`;

  const resp = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });

  if (!resp.ok) {
    throw new Error(`OAuth token exchange failed (${resp.status}): ${await resp.text()}`);
  }
  const data = await resp.json();
  if (!data.access_token) throw new Error('OAuth response missing access_token');
  return data.access_token;
}

async function signInWithEmailPassword(apiKey, email, password) {
  const resp = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    }
  );
  if (!resp.ok) {
    throw new Error(`Firebase sign-in failed (${resp.status}): ${await resp.text()}`);
  }
  const json = await resp.json();
  if (!json.idToken) throw new Error('Firebase sign-in response missing idToken');
  return json.idToken;
}

function decodeFirestoreValue(val) {
  if (!val || typeof val !== 'object') return val;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('nullValue' in val) return null;
  if ('timestampValue' in val) return val.timestampValue;
  if ('bytesValue' in val) return val.bytesValue;
  if ('referenceValue' in val) return val.referenceValue;
  if ('geoPointValue' in val) return val.geoPointValue;
  if ('arrayValue' in val) return (val.arrayValue.values || []).map(decodeFirestoreValue);
  if ('mapValue' in val) {
    const out = {};
    for (const [k, v] of Object.entries(val.mapValue.fields || {})) {
      out[k] = decodeFirestoreValue(v);
    }
    return out;
  }
  return null;
}

function decodeFirestoreDoc(docObj) {
  const parts = String(docObj.name || '').split('/');
  const id = parts[parts.length - 1] || '';
  const data = {};
  for (const [k, v] of Object.entries(docObj.fields || {})) {
    data[k] = decodeFirestoreValue(v);
  }
  return {
    id,
    _createTime: docObj.createTime || null,
    _updateTime: docObj.updateTime || null,
    ...data,
  };
}

async function fetchCollection(projectId, bearerToken, collectionName) {
  const items = [];
  let pageToken = '';
  do {
    const qs = new URLSearchParams({ pageSize: '300' });
    if (pageToken) qs.set('pageToken', pageToken);
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      projectId
    )}/databases/(default)/documents/${encodeURIComponent(collectionName)}?${qs}`;

    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${bearerToken}` },
    });
    if (!resp.ok) {
      throw new Error(`Firestore read (${collectionName}) failed (${resp.status}): ${await resp.text()}`);
    }
    const json = await resp.json();
    if (Array.isArray(json.documents)) {
      for (const d of json.documents) items.push(decodeFirestoreDoc(d));
    }
    pageToken = json.nextPageToken || '';
  } while (pageToken);

  return items;
}

async function fetchAllAuthUsers(projectId, accessToken) {
  const users = [];
  let nextPageToken = '';
  do {
    const qs = new URLSearchParams({ maxResults: '1000' });
    if (nextPageToken) qs.set('nextPageToken', nextPageToken);
    const url = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
      projectId
    )}/accounts:batchGet?${qs}`;

    const resp = await fetch(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'x-goog-user-project': projectId,
      },
    });
    if (!resp.ok) {
      throw new Error(`Firebase Auth export failed (${resp.status}): ${await resp.text()}`);
    }
    const json = await resp.json();
    if (Array.isArray(json.users)) users.push(...json.users);
    nextPageToken = json.nextPageToken || '';
  } while (nextPageToken);

  return users;
}

async function fetchAuthHashConfig(projectId, accessToken) {
  const url = `https://identitytoolkit.googleapis.com/admin/v2/projects/${encodeURIComponent(
    projectId
  )}/config`;

  const resp = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'x-goog-user-project': projectId,
    },
  });
  if (!resp.ok) {
    throw new Error(`Auth hashConfig lookup failed (${resp.status}): ${await resp.text()}`);
  }
  const json = await resp.json();
  const cfg = json.signIn?.hashConfig || json.hashConfig || null;
  if (!cfg) return null;
  return {
    projectId,
    algorithm: cfg.algorithm || '',
    signerKey: cfg.signerKey || '',
    saltSeparator: cfg.saltSeparator || '',
    rounds: cfg.rounds ?? null,
    memoryCost: cfg.memoryCost ?? null,
  };
}

function formatIsoTimestamp(value) {
  if (value === undefined || value === null || value === '') return '';
  const num = Number(value);
  if (Number.isFinite(num) && num > 0) return new Date(num).toISOString();
  const dt = new Date(value);
  return Number.isNaN(dt.getTime()) ? String(value) : dt.toISOString();
}

function csvCell(val) {
  const str = String(val ?? '');
  return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

function toAuthCsv(users) {
  const header = [
    'localId',
    'email',
    'emailVerified',
    'displayName',
    'providers',
    'googleSubjectId',
    'passwordHash',
    'salt',
    'disabled',
    'createdAt',
    'lastSignedInAt',
    'photoUrl',
  ];
  const rows = [header.join(',')];
  for (const u of users) {
    const providerList = Array.isArray(u.providerUserInfo) ? u.providerUserInfo : [];
    const providers = providerList.map((p) => p.providerId).filter(Boolean).join('|');
    const googleEntry = providerList.find((p) => p.providerId === 'google.com');
    rows.push(
      [
        u.localId || '',
        u.email || '',
        Boolean(u.emailVerified),
        u.displayName || '',
        providers,
        googleEntry?.rawId || '',
        u.passwordHash || '',
        u.salt || '',
        Boolean(u.disabled),
        formatIsoTimestamp(u.createdAt),
        formatIsoTimestamp(u.lastSignedInAt || u.lastLoginAt),
        u.photoUrl || '',
      ]
        .map(csvCell)
        .join(',')
    );
  }
  return rows.join('\n') + '\n';
}

function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    console.log(`Usage: node seo/export-migration.js [options]
  --service-account <path>  Firebase Service Account JSON (exports Auth + all Firestore data)
  --email <email>           Firebase Admin email (with --password, exports all Firestore data)
  --password <password>     Firebase Admin password
  --out <dir>               Output folder (default: ./migration-export)
  --auth-only               Export only Firebase Auth users (requires service account)
  --firestore-only          Export only Firestore collections`);
    return;
  }

  const webConfig = readFirebaseWebConfig();
  const sa = loadServiceAccount(args.serviceAccount);

  let projectId = sa?.project_id || webConfig.projectId || 'academix-a4755';
  let bearerToken = '';
  let hasAdminToken = false;

  if (sa) {
    console.log(`Authenticating with Service Account (${sa.client_email}) for project "${projectId}"...`);
    bearerToken = await getServiceAccountAccessToken(sa);
    hasAdminToken = true;
  } else if (args.email && args.password) {
    console.log(`Signing in as Admin (${args.email}) for Firestore REST export...`);
    bearerToken = await signInWithEmailPassword(webConfig.apiKey, args.email, args.password);
  } else {
    throw new Error(
      'Missing credentials. Pass --service-account <path> (recommended for Auth + Firestore) or --email + --password (Firestore only).'
    );
  }

  fs.mkdirSync(args.out, { recursive: true });
  const manifest = {
    projectId,
    exportedAt: new Date().toISOString(),
    authExported: false,
    authUserCount: 0,
    hashConfigExported: false,
    firestoreCounts: {},
  };

  if (!args.firestoreOnly) {
    if (!hasAdminToken) {
      console.warn('Skipping Firebase Auth export: service account credentials are required for Auth password hashes & batch account export.');
    } else {
      const authUsers = await fetchAllAuthUsers(projectId, bearerToken);
      writeJson(path.join(args.out, 'auth-users.json'), { users: authUsers });
      fs.writeFileSync(path.join(args.out, 'auth-users.csv'), toAuthCsv(authUsers), 'utf8');
      manifest.authExported = true;
      manifest.authUserCount = authUsers.length;
      console.log(`Exported ${authUsers.length} Firebase Auth accounts -> auth-users.json & auth-users.csv`);

      try {
        const hashConfig = await fetchAuthHashConfig(projectId, bearerToken);
        if (hashConfig) {
          writeJson(path.join(args.out, 'auth-hash-config.json'), hashConfig);
          manifest.hashConfigExported = Boolean(hashConfig.signerKey);
          if (hashConfig.signerKey) {
            console.log(`Exported password hashConfig (${hashConfig.algorithm}) -> auth-hash-config.json`);
          } else {
            console.warn(
              'hashConfig response omitted signerKey (service account needs firebaseauth.configs.getHashConfig / Owner role, or copy Password hash parameters from Firebase Console).'
            );
          }
        }
      } catch (err) {
        console.warn(`Could not fetch Auth hashConfig: ${err.message}`);
      }
    }
  }

  if (!args.authOnly) {
    const collections = {};
    for (const col of FIRESTORE_COLLECTIONS) {
      const docs = await fetchCollection(projectId, bearerToken, col);
      collections[col] = docs;
      manifest.firestoreCounts[col] = docs.length;
      writeJson(path.join(args.out, 'firestore', `${col}.json`), docs);
      console.log(`Exported Firestore collection "${col}": ${docs.length} docs`);
    }
    writeJson(path.join(args.out, 'firestore-full-backup.json'), {
      exportedAt: manifest.exportedAt,
      projectId,
      collections,
    });
  }

  writeJson(path.join(args.out, 'manifest.json'), manifest);
  console.log(`\nExport complete -> ${args.out}`);
}

module.exports = { toAuthCsv, fetchAuthHashConfig };

if (require.main === module) {
  main().catch((err) => {
    console.error('\nExport failed:', err.message);
    process.exit(1);
  });
}

