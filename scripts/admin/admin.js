'use strict';
const $ = selector => document.querySelector(selector);
const modal = $('dialog');
const content = $('#content');
const token = location.hash.slice(1) || sessionStorage.getItem('access');
history.replaceState(null, '', '/');
if (token) sessionStorage.setItem('access', token);
const inactivity = () => setTimeout(() => end('Session timed out. Reopen the publisher dashboard.'), 30 * 60000);
let expiry = inactivity();
const money = value => 'LKR ' + value.toLocaleString('en-US');
let rates;
let shops = [], filter = 'all', selected, pending, busy = false;
const escape = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const format = (date, time = false) => new Date(date).toLocaleString('en-GB', {
  dateStyle: 'medium', timeStyle: time ? 'short' : undefined, timeZone: 'Asia/Colombo',
});
const title = word => escape(word[0].toUpperCase() + word.slice(1));
const nameOf = s => s.name || 'Shop ' + s.shop.slice(0, 8);
const badge = s => `<span class="badge ${escape(s.status)}">${{ active:'Active', cancelled:'Ending', grace:'In grace', expired:'Expired' }[s.status]}</span>`;
const row = (label, value) => `<div class="row"><span>${label}</span><b>${escape(value)}</b></div>`;
const btn = (action, label, primary = false) =>
  `<button type="button" data-click="${action}" class="${primary ? 'primary' : ''}">${label}</button>`;
const agree = (id, text) => `<label class="check"><input type="checkbox" required name="${id}">${text}</label>`;
const submit = (text, back = 'close') => `<div class="actions bottom">${btn(back, 'Back')}<button class="primary">${text}</button></div>`;
const reference = () => ({ shop: selected.shop, serial: selected.serial });
const metrics = {
  all: ['All shops', 'Registered counters', () => true, 'M3 10h18L18 4H6z M5 10v10h14V10 M10 20v-6h4v6'],
  active: ['Active plans', 'Current paid terms', s => s.status === 'active', 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M8 12l3 3 5-6'],
  due: ['Renewals due', 'Within 14 days or overdue', s => s.due, 'M4 5h16v16H4z M8 3v4 M16 3v4 M4 10h16 M12 13v2l2 1'],
  pending: ['Awaiting confirmation', 'Check installation', s => !s.confirmed, 'M5 3h14v18H5z M9 8h6 M9 12h6 M9 16h3'],
};

function end(message) {
  clearTimeout(expiry);
  sessionStorage.removeItem('access');
  document.body.innerHTML = '<main class="wrap"><h1 class="heading">Session closed</h1><p>' + escape(message) + '</p></main>';
}
async function api(action, data = {}) {
  let r;
  try {
    r = await fetch('/api/' + action, {method:'POST', headers: {
      'Content-Type':'application/json', Authorization:'Bearer ' + token,
    }, body:JSON.stringify(data)});
  } catch {
    end('Reopen the publisher dashboard and check the latest revision before trying again.');
    throw new Error('Session ended.');
  }
  clearTimeout(expiry);
  expiry = inactivity();
  const body = await r.json();
  if (r.status === 403) end(body.error);
  if (!r.ok) throw new Error(body.error);
  return body;
}
function alertUser(message) {
  const field = $(modal.open ? '#problem' : '#alert');
  if (!field) return;
  field.textContent = message;
  field.hidden = !message;
  if (message) field.scrollIntoView({block:'nearest'});
}
function show(label, html) {
  $('#title').textContent = label;
  content.innerHTML = html;
  $('#problem').hidden = true;
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
  content.querySelector('input,button')?.focus({preventScroll:true});
}
function draw() {
  $('#metrics').innerHTML = Object.entries(metrics).map(([key,[label,hint,test,path]]) =>
    `<button data-filter="${key}" aria-pressed="${filter === key}"><span class="row">${label}
     <svg aria-hidden="true" viewBox="0 0 24 24"><path d="${path}"/></svg></span>
     <strong>${shops.filter(test).length}</strong><small>${hint}</small></button>`).join('');
  const query = $('#search').value.toLowerCase().trim();
  const found = shops.filter(s => metrics[filter][2](s) &&
    (!$('#status').value || $('#status').value === s.status) && (!$('#plan').value || $('#plan').value === s.plan) &&
    [nameOf(s), s.owner, s.contact, s.shop, s.subscription, s.counter].join(' ').toLowerCase().includes(query));
  $('#rows').innerHTML = found.map(s => {
    const id = escape(s.shop), name = escape(nameOf(s));
    return `<tr><td><div class="shop"><span class="icon">${escape(nameOf(s).slice(0,2).toUpperCase())}</span>
      <div><button class="shop" data-shop="${id}"><b>${name}</b></button><small>${escape(s.owner || s.shop.slice(0, 8))}</small></div></div></td>
      <td>${title(s.plan)}</td><td>${badge(s)}</td><td class="${s.due ? 'due' : ''}">${format(s.until)}</td>
      <td>${s.confirmed ? 'Confirmed' : 'Pending'}</td><td><button data-shop="${id}" aria-label="Manage ${name}">Manage →</button></td></tr>`;
  }).join('');
  $('#count').textContent = found.length + ' of ' + shops.length + (shops.length === 1 ? ' shop' : ' shops');
  $('#empty').hidden = !!found.length;
  $('#empty').innerHTML = shops.length ? '<h3>No matching shops</h3><p>Try another name or filter.</p>' + btn('reset','Clear filters') :
    '<h2>Activate your first shop</h2><p>Ask the owner to set up recovery, then send the counter request from Settings → License in a licensed TEST build.</p>' + btn('activate','Start onboarding',true);
}
async function refresh() {
  const data = await api('list');
  shops = data.shops;
  rates = data.rates;
  $('#setup').hidden = !data.setup;
  $('#directory').hidden = !!data.setup;
  $('#add').disabled = !!data.setup;
  if (!data.setup) draw();
  $('#alert').hidden = !data.errors?.length;
  $('#alert').textContent = data.errors?.length ?
    'These records could not be verified. Check the publisher backup before making changes. ' + data.errors.join(', ') : '';
}
async function detail(id, message = '') {
  selected = shops.find(s => s.shop === id);
  if (!selected) throw new Error('Refresh and check this shop in the vault.');
  const s = selected;
  const change = s.status === 'active' ? btn('cancel','Schedule cancellation') :
    s.status === 'cancelled' ? btn('resume','Resume subscription') : '';
  show(nameOf(s), `${message ? '<div class="note">' + escape(message) + '</div>' : ''}
    <div class="row"><div><h3>${escape(s.owner || 'Owner details')}</h3><p>${escape(s.contact || 'No contact saved')}</p></div>${btn('edit','Edit details')}</div>
    <div class="box"><div class="row"><b>${title(s.plan)} · Revision ${s.serial}</b>${badge(s)}</div>
    ${row('Term ends', format(s.until,true))}${row('Counter',s.counter)}
    <details><summary>Subscription and shop IDs</summary>${row('Subscription',s.subscription)}${row('Shop',s.shop)}</details></div>
    <div class="actions">${btn('renew','Renew plan',true)}${btn('replace','Replace device')}${change}</div>
    <h3>${s.confirmed ? 'Installation confirmed' : 'Complete handover'}</h3>
    <p>Send the current license to the owner for Settings → License. Resend this file if delivery fails. Issuing another renewal adds another term.</p>
    <div class="actions">${btn('license','Download license')}${s.replaced ? btn('retirement','Old device retirement') : ''}</div>
    ${s.replaced ? '<p>Install the retirement file on the old counter if available. An offline device cannot be stopped remotely.</p>' : ''}
    ${!s.confirmed && s.transfer ? '<p>Share the new owner transfer file separately and ask the owner to store it off the counter.</p>' + btn('transfer','Get owner transfer file') : ''}
    ${s.confirmed ? '' : btn('handover','Confirm installation')}
    <details id="history"><summary>Subscription history</summary><ol></ol></details>`);
  const target = $('#history ol');
  const {entries} = await api('history', reference());
  target.innerHTML = entries.map(e => `<li>${escape(e.action)} · ${escape(e.plan)} · Revision ${e.serial}
    ${e.estimate ? row('TEST estimate', money(e.estimate.total)) : ''}
    <p>${format(e.issued,true)} — term ends ${format(e.until)}</p></li>`).join('');
}
const labels = {activate:'Add shop', renew:'Renew plan', cancel:'Schedule cancellation', resume:'Resume subscription', replace:'Replace device'};
const guidance = {
  activate: 'Ask the owner to register the shop and set up recovery in the licensed TEST app. Get the request from Settings → License.',
  renew: 'Request a fresh file from the current counter. Early renewals extend the paid term. A late renewal starts today.',
  cancel: 'Access ends at the paid date without grace once the owner installs the new file.',
  resume: 'Restore the remaining term and renewal grace without charging for a new term.',
  replace: 'Recover the existing shop from its protected backup on the new device. Issue a fresh recovery key there and export its request. Keep the old counter out of use.',
};
function fields(s) {
  return `<label>Shop name<input name="name" required maxlength="80" value="${escape(s?.name)}"></label>
    <label>Owner name (optional)<input name="owner" maxlength="80" value="${escape(s?.owner)}"></label>
    <label>Email or phone (optional)<input name="contact" maxlength="120" value="${escape(s?.contact)}"></label>`;
}
function wizard(operation) {
  if (operation === 'activate') selected = undefined;
  const paid = ['activate','renew'].includes(operation);
  show(labels[operation], `<form id="request" data-operation="${operation}" autocomplete="off">
    ${selected ? '<h3>' + escape(nameOf(selected)) + '</h3>' : ''}
    <p>${guidance[operation]} Never request the owner PIN or backup key.</p>
    ${selected ? '' : fields()}
    ${paid ? `<label>Subscription plan<select name="plan"><option value="monthly">Monthly · ${money(rates.monthly)}</option>
       <option value="annual" ${selected?.plan === 'annual' ? 'selected' : ''}>Annual · ${money(rates.annual)}</option></select></label>
       <small>TEST examples only. ${selected ? 'No setup fee on renewal.' : 'One-time setup · ' + money(rates.setup)}</small>` : ''}
    <label>${operation === 'replace' ? 'New counter' : 'Counter'} request<input type="file" name="request" accept=".solerequest" required></label>
    ${operation === 'replace' ? '<label>Current owner transfer file<input type="file" name="transfer" accept=".soletransfer" required></label>' : ''}
    ${submit('Review request', selected ? 'detail' : 'close')}</form>`);
}
async function review(form, data) {
  const operation = form.dataset.operation;
  if (!data.request.size || data.request.size > 8192 || data.transfer?.size > 128) throw new Error('Select the original request and transfer files.');
  const preview = await api('review', { ...data, operation, ...(selected ? reference() : {}),
    text: await data.request.text(), transfer: await data.transfer?.text() });
  pending = { ticket:preview.ticket, form };
  const paid = ['activate','renew'].includes(operation);
  show('Review · ' + labels[operation], `<form id="issue">
    <div class="note">Signed request verified. Compare the shop ID and counter with the owner.</div>
    <div class="box">${row('Shop', selected ? nameOf(selected) : data.name)}${row('Shop ID', preview.shop)}
      ${operation === 'replace' ? row('Old counter',selected.counter) : ''}${row('Counter',preview.counter)}
      ${row('Plan',title(preview.plan))}${selected ? row('Current term ends',format(selected.until,true)) : ''}
      ${row('Expected end',format(preview.until,true))}${row('Result',preview.status)}</div>
    <div class="box"><b>TEST prices · Examples only</b>
      ${paid ? row('Subscription',money(preview.quote.term)) + row('Setup',money(preview.quote.setup)) : ''}
      ${row('Estimated total',money(preview.quote.total))}</div>
    ${agree('verified','I verified the owner, shop ID and counter.')}
    ${paid ? agree('paid','I confirmed payment separately. SoleDesk will not collect money.') : ''}
    ${operation === 'replace' ? agree('retired','The old counter is out of service. The current transfer file will stop working.') : ''}
    ${submit('Issue license','back')}</form>`);
}
async function download(file, separate = false) {
  const result = await api('download',{ ...reference(), file, separate });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([result.text], {type:'application/octet-stream'}));
  link.download = result.file;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
async function click(button) {
  const action = button.dataset.click;
  if (button.dataset.shop) return detail(button.dataset.shop);
  if (button.dataset.filter || action === 'reset') {
    filter = button.dataset.filter || 'all';
    $('#status').value = $('#plan').value = $('#search').value = '';
    draw();
    return;
  }
  if (Object.hasOwn(labels, action)) return wizard(action);
  switch (action) {
    case 'setup':
      return show('Create a TEST issuer', `<form id="initialize">
        <p>This creates a new signing key in the publisher vault. Keep the vault private and back it up before issuing licenses.</p>
        ${agree('newIssuer','This is a new issuer on a protected computer. I have no existing issuer to restore.')}
        ${submit('Create issuer')}</form>`);
    case 'edit':
      return show('Edit shop details', `<form id="edit" autocomplete="off">${fields(selected)}
      <p>Contact details stay on this computer and are excluded from license files.</p>${submit('Save details','detail')}</form>`);
    case 'back':
      $('#title').textContent = labels[pending.form.dataset.operation];
      content.replaceChildren(pending.form);
      modal.scrollTop = 0;
      pending = undefined;
      return;
    case 'close': return modal.close();
    case 'detail': return detail(selected.shop);
    case 'license': return download('counter.solelicense');
    case 'retirement': return download('retired.solelicense');
    case 'transfer':
      return show('Private owner transfer file', `<form id="private">
        <p>This file authorizes a future device change. Remove the download from this computer after secure delivery. Keep the original vault intact.</p>
        ${agree('separate','I verified the recipient and will use a separate private channel.')}
        ${submit('Download transfer file','detail')}</form>`);
    case 'handover':
      return show('Confirm installation', `<form id="confirm">
        <p>Confirm revision ${selected.serial} with ${escape(nameOf(selected))}. This records their report locally.</p>
        ${agree('handedOver','The owner confirmed installation' + (selected.transfer ? ' and stored the transfer file separately. Its dashboard download will close.' : '.'))}
        ${submit('Mark confirmed','detail')}</form>`);
    case 'refresh': return refresh();
    case 'end':
      await api('close');
      return end('Launch SoleDesk Admin again for a new private session.');
  }
}
async function save(form) {
  const data = Object.fromEntries(new FormData(form));
  const checked = key => data[key] === 'on';
  if (form.id === 'request') return review(form,data);
  if (form.id === 'initialize') {
    await api('init',{newIssuer:checked('newIssuer')});
    await refresh();
    return show('Issuer ready','<p>Back up the private vault. Use the licensed TEST build from this issuer before asking for the first counter request.</p>' + btn('close','Done',true));
  }
  if (form.id === 'private') {
    await download('owner.soletransfer',checked('separate'));
    return detail(selected.shop, 'Deliver the transfer file privately. Keep it separate from the license.');
  }
  let id = selected?.shop, message;
  if (form.id === 'issue') {
    const result = await api('issue',{ticket:pending.ticket, verified:checked('verified'), paid:checked('paid'), retired:checked('retired')});
    id = result.shop;
    pending = undefined;
    message = 'License issued. Back up the vault and complete handover below.';
  } else if (form.id === 'confirm') {
    await api('confirm',{...reference(), handedOver:checked('handedOver')});
    message = 'Installation confirmed by owner.';
  } else if (form.id === 'edit') {
    await api('edit',{...reference(), ...data, version:selected.version});
    message = 'Shop details saved.';
  }
  await refresh();
  return detail(id, message);
}
async function run(work) {
  if (busy) return;
  busy = true;
  const area = modal.open ? modal : $('main');
  area.setAttribute('aria-busy','true');
  if (modal.open) alertUser('');
  try { await work(); }
  catch (err) { alertUser(err.message); }
  finally { busy = false; area.removeAttribute('aria-busy'); }
}
document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (button && (button.type !== 'submit' || !button.form)) run(() => click(button));
});
document.addEventListener('submit', event => {
  event.preventDefault();
  run(() => save(event.target));
});
modal.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
modal.addEventListener('close', () => { content.replaceChildren(); pending = undefined; selected = undefined; });
$('#search').oninput = $('#status').onchange = $('#plan').onchange = draw;
run(refresh);
