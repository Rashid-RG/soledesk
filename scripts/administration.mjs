// Only the publisher process has filesystem access. Never use client paths.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, renameSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { current, check, guardRoot, initialize, issue, prepare, publisher, root, termStatus } from './issuer.mjs';
import { quote, rates } from '../src/domain/pricing.ts';
import { DAY, validId, verifyGrant } from '../src/domain/license.ts';

const read = path => readFileSync(path, 'utf8');
const write = (file, data) => writeFileSync(file, data, { mode: 0o600, flag: 'wx', flush: true });
const confirmed = g => join(root, g.shop, 'confirmed-' + g.serial);
const detailsFile = shop => join(root, shop, 'profile.json');

function customer(data) {
  function field(text, limit, required = false) {
    check(typeof text === 'string' && text.length <= limit && !/[\x00-\x1f\x7f]/.test(text) &&
      (!required || text.trim()), 'Check the shop name, owner and contact details.');
    return text.trim();
  }
  return { name: field(data?.name, 80, true), owner: field(data.owner, 80), contact: field(data.contact, 120) };
}

function profile(shop) {
  const file = detailsFile(shop);
  const initial = join(root, shop, '1', 'customer.json');
  if (existsSync(file)) {
    const saved = JSON.parse(read(file));
    check(Number.isSafeInteger(saved.version) && saved.version > 0, 'Verify the shop details.');
    return { version: saved.version, ...customer(saved) };
  }
  return { version: 0, ...(existsSync(initial) ? customer(JSON.parse(read(initial))) : { name: '', owner: '', contact: '' }) };
}

function summary(g) {
  const status = termStatus(g);
  return { shop: g.shop, subscription: g.subscription, counter: g.device.slice(-14, -2),
    serial: g.serial, issued: g.issued, until: g.until, plan: g.plan, status,
    due: status === 'grace' || status === 'expired' || g.until - Date.now() <= 14 * DAY,
    transfer: g.transferSerial === g.serial, replaced: g.transferSerial === g.serial && g.serial > 1 };
}

async function list() {
  guardRoot();
  if (!existsSync(root)) return { setup: true, shops: [] };
  const issuer = publisher();
  const shops = [];
  const errors = [];
  for (const id of readdirSync(root).filter(validId)) {
    try {
      const state = await current(id, issuer);
      if (!state) continue;
      const g = state.previous;
      shops.push({ ...summary(g), ...profile(id), confirmed: existsSync(confirmed(g)) });
    } catch { errors.push(id); }
  }
  return { rates, shops: shops.sort((a, b) => a.until - b.until), errors };
}

async function latest(data) {
  const state = await current(data.shop, publisher());
  check(state && state.previous.serial === data.serial, 'Refresh the dashboard to view the latest revision.');
  return state.previous;
}

async function history(g) {
  const entries = [];
  const issuer = publisher();
  let prior;
  for (let serial = 1; serial <= g.serial; serial++) {
    const doc = read(join(root, g.shop, String(serial), 'counter.solelicense'));
    const grant = await verifyGrant(doc, issuer, g.shop, JSON.parse(JSON.parse(doc).body).device);
    check(grant.serial === serial && grant.subscription === g.subscription, 'Check the issuer history.');
    const action = !prior ? 'Activated' : grant.device !== prior.device ? 'Device replaced' :
      grant.until !== prior.until ? 'Renewed' : grant.status === 'cancelled' ? 'Cancellation scheduled' : 'Resumed';
    const file = join(root, g.shop, String(serial), 'quote.json');
    const estimate = existsSync(file) ? JSON.parse(read(file)) : undefined;
    entries.push({ action, estimate, serial, issued: grant.issued, plan: grant.plan, until: grant.until });
    prior = grant;
  }
  return { entries: entries.reverse() };
}

function download(g, data) {
  const file = data.file;
  const folder = join(root, g.shop, String(g.serial));
  if (file === 'owner.soletransfer') {
    check(data.separate === true && g.transferSerial === g.serial && !existsSync(confirmed(g)),
      'Owner transfer files are available separately during handover only.');
  } else {
    check(file === 'counter.solelicense' || (file === 'retired.solelicense' &&
      g.transferSerial === g.serial && g.serial > 1), 'Choose an available license.');
  }
  return { file, text: read(join(folder, file)) };
}

export function administration() {
  const pending = new Map();
  return async (action, data) => {
    if (action === 'list') return list();
    if (action === 'init') {
      check(data.newIssuer === true && !existsSync(root), 'Only initialize a new publisher vault.');
      initialize();
      return list();
    }
    if (action === 'review') {
      const { operation, text, plan, transfer, shop, serial } = data;
      const activation = operation === 'activate';
      const paid = activation || operation === 'renew';
      check(typeof text === 'string' && text.length <= 8192, 'Choose a signed counter request.');
      check(activation || (validId(shop) && Number.isSafeInteger(serial) && serial > 0), 'Select a shop.');
      if (operation === 'replace') check(typeof transfer === 'string' && transfer.length <= 128, 'Select the owner transfer file.');
      const details = activation ? customer(data) : undefined;
      const input = { action: operation, text, plan: paid ? plan : undefined,
        transfer: operation === 'replace' ? transfer : undefined, retired: operation === 'replace',
        expectedShop: activation ? undefined : shop, expectedSerial: activation ? 0 : serial };
      const { grant } = await prepare(input);
      const ticket = randomUUID();
      for (const [id, item] of pending) if (item.expires < Date.now()) pending.delete(id);
      check(pending.size < 100, 'Close unused reviews and restart the dashboard.');
      pending.set(ticket, { input, details, paid, expires: Date.now() + 300000 });
      return { ticket, ...summary(grant), quote: quote(operation, grant.plan) };
    }
    if (action === 'issue') {
      const item = pending.get(data.ticket);
      check(item && item.expires > Date.now(), 'Review the request again before issuing.');
      check(data.verified === true, 'Verify the owner and request first.');
      if (item.paid) check(data.paid === true, 'Confirm payment outside SoleDesk first.');
      if (item.input.action === 'replace') check(data.retired === true, 'Confirm that the old counter is out of service.');
      pending.delete(data.ticket);
      const { grant } = await issue(item.input, item.details);
      return summary(grant);
    }
    const g = await latest(data);
    if (action === 'history') return history(g);
    if (action === 'download') return download(g, data);
    if (action === 'confirm') {
      check(data.handedOver === true, 'Confirm installation with the shop first.');
      write(confirmed(g), new Date().toISOString());
      return {};
    }
    if (action === 'edit') {
      const before = profile(g.shop);
      check(data.version === before.version, 'Shop details have changed. Refresh and try again.');
      const file = detailsFile(g.shop);
      const tmp = file + '.' + randomUUID();
      try {
        write(tmp, JSON.stringify({ ...customer(data), version: before.version + 1 }));
        renameSync(tmp, file);
      } finally { rmSync(tmp, { force: true }); }
      return {};
    }
    throw new Error('Unknown dashboard action.');
  };
}
