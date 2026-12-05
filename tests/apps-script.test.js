// Tests apps-script/Code.gs against a mock of the Google services:  node tests/apps-script.test.js
const fs = require('fs'), vm = require('vm');
const code = fs.readFileSync(require('path').join(__dirname, '../apps-script/Code.gs'), 'utf8');
const catalogue = fs.readFileSync(require('path').join(__dirname, '../catalogue.json'), 'utf8');
// chainable no-op for builders and formatting
const chain = () => new Proxy(function () {}, { get: (t, k) => k === 'build' ? () => ({}) : chain, apply: () => chain() });
function Sheet(name) {
  this.name = name; this.data = [];
  const self = this;
  const cell = (r, c) => { while (self.data.length < r) self.data.push([]); return self.data[r - 1][c - 1]; };
  this.getName = () => name;
  this.getLastRow = () => { for (let i = self.data.length; i > 0; i--) if ((self.data[i-1]||[]).some(v => v !== '' && v != null)) return i; return 0; };
  this.getMaxRows = () => 1000;
  this.clear = () => { self.data = []; return self; };
  this.getRange = (r, c, nr = 1, nc = 1) => {
    if (typeof r === 'string') return Object.assign(chain(), { setValue() { return this; }, offset() { return chain(); } });
    let P;
    const rng = {
      setValues(v) { v.forEach((row, i) => row.forEach((x, j) => { while (self.data.length < r + i) self.data.push([]); self.data[r - 1 + i][c - 1 + j] = x; })); return P; },
      setValue(x) { return rng.setValues([[x]]); },
      getValues() { const out = []; for (let i = 0; i < nr; i++) { const row = []; for (let j = 0; j < nc; j++) { const v = cell(r + i, c + j); row.push(v == null ? '' : v); } out.push(row); } return out; },
      getValue() { return rng.getValues()[0][0]; },
    };
    P = new Proxy(rng, { get: (t, k) => k in t ? t[k] : () => P });
    return P;
  };
  return new Proxy(this, { get: (t, k) => k in t ? t[k] : () => chain() });
}

// ---- a mock Google Form (the script now only retires the old one, in removeForm). Like Google's: a question
// just added is a typed item (CheckboxItem, ListItem, ...) without the as...Item() methods; one read
// back with getItems or getItemById is a plain Item with them.
function makeForm() {
  let next = 1; const items = []; // plain-Item handles
  const header = { title: '', description: '' };
  const AS = ['asCheckboxItem', 'asMultipleChoiceItem', 'asListItem', 'asTextItem', 'asParagraphTextItem', 'asPageBreakItem'];
  const handles = t => {
    let typed, plain;
    const get = isPlain => (o, k) => {
      if (k in o) return o[k];
      if (k === 'getId') return () => o.id;
      if (k === 'getTitle') return () => o.title;
      if (k === 'getType') return () => o.type;
      if (k === 'getIndex') return () => items.findIndex(i => i.__t === o);
      if (k === '__t') return o;
      if (AS.includes(k)) {
        if (!isPlain) return undefined; // a typed item has no as...Item(): calling it throws, as in Apps Script
        return () => typed;
      }
      if (k === 'setTitle') return v => { o.title = v; return typed; };
      if (k === 'setChoiceValues') return v => { o.choices = v.slice(); return typed; };
      if (k === 'getChoices') return () => o.choices.map(v => ({ getValue: () => v }));
      if (k === 'setHelpText') return v => { o.help = v; return typed; };
      if (k === 'createResponse') return v => ({ item: o, v });
      return () => typed;
    };
    typed = new Proxy(t, { get: get(false) });
    plain = new Proxy(t, { get: get(true) });
    return { typed, plain };
  };
  const form = new Proxy({}, { get: (_, k) => {
    if (k === 'items') return items;
    if (k === 'header') return header;
    if (k === 'getId') return () => 'F';
    if (k === 'getPublishedUrl') return () => 'https://forms/F/viewform';
    if (k === 'getEditUrl') return () => 'https://forms/F/edit';
    if (k === 'setTitle') return v => { header.title = v; return form; };
    if (k === 'setDescription') return v => { header.description = v; return form; };
    if (k === 'getItems') return type => items.filter(i => !type || i.__t.type === type);
    if (k === 'getItemById') return id => items.find(i => i.__t.id === id) || null;
    if (k === 'deleteItem') return i => { const n = items.findIndex(x => x.__t === i.__t); if (n >= 0) items.splice(n, 1); };
    if (k === 'moveItem') return (from, to) => { const [i] = items.splice(from, 1); items.splice(to, 0, i); };
    if (k === 'createResponse') return () => { const r = { parts: [] }; r.withItemResponse = x => { r.parts.push(x); return r; }; r.toPrefilledUrl = () => 'https://forms/F/prefill?' + r.parts.map(x => x.v.join(',')).join('&'); return r; };
    const add = { addTextItem: 'TEXT', addParagraphTextItem: 'PARA', addListItem: 'LIST', addPageBreakItem: 'PB',
      addCheckboxItem: 'CHECKBOX', addMultipleChoiceItem: 'MC' }[k];
    if (add) return () => { const h = handles({ id: next++, type: add, title: '', choices: [] }); items.push(h.plain); return h.typed; };
    return () => form;
  } });
  return form;
}
const sheets = {};
const ss = { getId: () => 'SHEET', getUrl: () => 'https://docs.google.com/sheet', getSheetByName: n => sheets[n] || null,
  insertSheet: n => (sheets[n] = new Sheet(n)) };
const props = {};
const ctx = {
  console, JSON, Math, Date, String, Number, Object, Array, Error,
  SpreadsheetApp: { getActive: () => ss, openById: () => ss, newDataValidation: chain, newConditionalFormatRule: chain },
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; }, deleteProperty: k => { delete props[k]; } }) },
  UrlFetchApp: { fetch: () => ({ getResponseCode: () => 200, getContentText: () => catalogue }) },
  CacheService: { getScriptCache: () => { const m = ctx.__cache; return { get: k => m[k] || null, put: (k, v) => { m[k] = v; } }; } },
  __cache: {},
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  Utilities: { getUuid: () => 'abcd1234-ef56-7890-abcd-1234567890ab', sleep() {}, formatDate: () => '261019',
    Charset: { UTF_8: 'utf8' }, base64Encode: (str) => Buffer.from(str, 'utf8').toString('base64'),
    base64Decode: b64 => Buffer.from(b64, 'base64'), newBlob: bytes => ({ getDataAsString: () => Buffer.from(bytes).toString('utf8') }) },
  Session: { getScriptTimeZone: () => 'Asia/Dhaka', getEffectiveUser: () => ({ getEmail: () => 'me@x' }) },
  ContentService: { MimeType: { JSON: 'json' }, createTextOutput: s => ({ setMimeType: () => ({ body: s }) }) },
  MailApp: { sendEmail: (...a) => { ctx.__mail.push(a); } }, __mail: [],
  Logger: { log: s => console.log('  LOG', s) },
  FormApp: { ItemType: { MULTIPLE_CHOICE: 'MC', LIST: 'LIST', CHECKBOX: 'CHECKBOX', TEXT: 'TEXT' }, DestinationType: { SPREADSHEET: 'S' },
    openById: () => { if (!ctx.__form) throw new Error('no form'); return ctx.__form; },
    create: () => (ctx.__form = makeForm()), createTextValidation: chain },
  ScriptApp: { getProjectTriggers: () => [], deleteTrigger() {}, newTrigger: chain },
};
vm.createContext(ctx); vm.runInContext(code, ctx);
const run = s => vm.runInContext(s, ctx);
const post = obj => JSON.parse(run(`doPost({postData:{contents:${JSON.stringify(JSON.stringify(obj))}}})`).body);
let fail = 0; const check = (name, cond, extra) => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); if (!cond) fail++; };

props.SHEET_ID = 'SHEET';
run(`setupOrdersSheet_(ss_()); writeCatalogueSheet_(ss_(), fetchCatalogue_()); showAdminKey();`);
const key = props.ADMIN_KEY;
check('admin key made', /^[0-9a-f]{16}$/.test(key), key);
const g0 = JSON.parse(run(`doGet({parameter:{action:'settings'}})`).body);
check('settings via doGet', g0.ok && g0.settings.binding.length === 1 && g0.settings.binding[0].name === 'Stapled', JSON.stringify(g0.settings.binding));
check('Settings tab keeps spiral, unavailable', JSON.stringify(run('settings_()').binding).includes('"Spiral binding"'));
check('ping', JSON.parse(run('doGet({parameter:{}})').body).service === 'study-notes print orders');

// a Settings tab as the previous script wrote it: one price per page, the old note
run(`writeSettings_(Object.assign(defaultSettings_(), {}))`);
const old = sheets.Settings.data;
old.push(['price_per_page', '0.5', ''], ['show_estimate', 'true', '']);
old.forEach(r => { if (r[0] === 'price_note') r[1] = JSON.stringify("At printing cost, no profit. The price can move a little with paper and printing costs, so I'll confirm it on WhatsApp before printing."); });
old.splice(old.findIndex(r => r[0] === 'print'), 1); old.splice(old.findIndex(r => r[0] === 'hidden'), 1);
const mig = run('settings_()');
check('old price per page becomes black-and-white rate', mig.print[0].price_per_page === 0.5 && mig.print[1].name === 'Colour' && !mig.print[1].available, JSON.stringify(mig.print));
check('old price note replaced', mig.price_note.startsWith('At printing cost. The price can vary slightly'));
check('hidden defaults', JSON.stringify(mig.hidden) === '{"subjects":[],"items":[]}');
run('writeSettings_(settings_())');
check('price_per_page row dropped', !sheets.Settings.data.some(r => r[0] === 'price_per_page'));

const g = JSON.parse(run(`doGet({parameter:{action:'settings'}})`).body).settings;
check('page settings: print types', g.print.length === 1 && g.print[0].name === 'Black and white', JSON.stringify(g.print));

const order = { name: 'A', studentId: '1', phone: '01352679856', print: 'Black and white', binding: 'Stapled', pickup: g.pickup[0], payment: 'bKash',
  items: [{ id: 'EEE475-2019-20-pack', copies: 2 }, { id: 'EEE421-2020-21-pack', copies: 1 }] };
let r = post(order);
check('order accepted', r.ok && /^SN-261019-/.test(r.orderId), JSON.stringify(r));
let rows = sheets.Orders.data.slice(1).filter(x => x.length);
// estimate = pages x 0.5 x copies, rounded; the page counts come from catalogue.json (they change when a pack is rebuilt)
const pagesOf = id => JSON.parse(catalogue).items.find(it => it.id === id).pages;
const est1 = Math.round(pagesOf('EEE475-2019-20-pack') * 0.5 * 2), est2 = Math.round(pagesOf('EEE421-2020-21-pack') * 0.5);
check('two rows, estimate and print type saved', rows.length === 2 && rows[0][20] === est1 && rows[1][20] === est2 && rows[0][21] === 'Black and white',
  rows.map(x => x[11] + ' x' + x[12] + ' est=' + x[20] + ' ' + x[21]).join('; '));
check('status in column T', ORDER_STATUS_OK());
function ORDER_STATUS_OK() { return rows[0][19] === 'New' && run('STATUS_COL') === 20; }
check('default dept/batch', rows[0][5] === 'EEE' && rows[0][6] === '2021-22');
check('colour refused while unavailable', post({ ...order, print: 'Colour' }).error === 'That print type is not available now.');
check('missing print type refused', /print type/.test(post({ ...order, print: undefined }).error || ''));
check('spiral refused', post({ ...order, binding: 'Spiral binding' }).error === 'That binding is not available now.');
check('unknown pack refused', /Unknown pack/.test(post({ ...order, items: [{ id: 'X', copies: 1 }] }).error));
check('bad phone refused', /valid phone/.test(post({ ...order, phone: '123' }).error));
check('spam bot ignored', post({ ...order, website: 'x' }).orderId === 'SN-0');

check('wrong key refused', post({ action: 'adminLoad', key: 'nope' }).error === 'Wrong admin key.');
const L = post({ action: 'adminLoad', key });
check('admin load', L.ok && L.sheet && Array.isArray(L.settings.print));
const st = L.settings;
st.print[1].available = true; st.print[1].price_per_page = 3;
st.binding[1].available = true; st.binding[1].price = 30;
st.hidden = { subjects: ['EEE337'], items: ['EEE475-2020-21-pack'] };
let S = post({ action: 'adminSave', key, settings: st });
check('admin save', S.ok, S.error || '');
const g2 = JSON.parse(run(`doGet({parameter:{action:'settings'}})`).body).settings;
check('page sees colour, spiral and hidden', g2.print.length === 2 && g2.binding.length === 2 && g2.hidden.items[0] === 'EEE475-2020-21-pack');
r = post({ ...order, print: 'Colour', binding: 'Spiral binding', items: [{ id: 'EEE475-2019-20-pack', copies: 1 }] });
const last = sheets.Orders.data.filter(x => x.length).slice(-1)[0];
const colourEst = pagesOf('EEE475-2019-20-pack') * 3 + 30;
check(`colour estimate (pages*3+30=${colourEst})`, r.ok && last[20] === colourEst && last[21] === 'Colour', last[20] + ' ' + last[21]);
check('hidden pack refused', /Unknown pack/.test(post({ ...order, items: [{ id: 'EEE475-2020-21-pack', copies: 1 }] }).error));
check('pack of hidden subject refused', /Unknown pack/.test(post({ ...order, items: [{ id: 'EEE337-2021-22-pack', copies: 1 }] }).error));
st.print.forEach(o => { o.available = false; });
check('save refuses no print type', /print type/.test(post({ action: 'adminSave', key, settings: st }).error));
st.print[0].available = true;
st.binding.forEach(b => { b.available = false; });
check('save refuses no binding', /At least one binding/.test(post({ action: 'adminSave', key, settings: st }).error));
st.binding[0].available = true; st.accepting_orders = false;
post({ action: 'adminSave', key, settings: st });
check('paused refuses orders', /paused/.test(post(order).error));
for (let i = 0; i < 10; i++) post({ action: 'adminLoad', key: 'bad' });
check('lockout after 10 wrong keys', /Too many/.test(post({ action: 'adminLoad', key }).error));
check('emails sent per order', ctx.__mail.length === 2, ctx.__mail.length);

// ---- setup and upgrade (no form any more), payment details, a pack whose page count changed
ctx.__mail.length = 0;
run(`(function(){ const st = settings_(); st.accepting_orders = true; st.hidden = { subjects: [], items: [] };
  st.print = [{ name: 'Black and white', price_per_page: 0.5, available: true }]; writeSettings_(st); })()`);
run('setup()');
check('setup makes no form', !ctx.__form && !props.FORM_ID);
run('upgrade()');
check('upgrade wrote all order headers', sheets.Orders.data[0][21] === 'Print' && sheets.Orders.data[0][19] === 'Status' && sheets.Orders.data[0][22] === 'Mobile');
check('catalogue tab has no form-link column', sheets.Catalogue.data[0].length === 9 && sheets.Catalogue.data[0][8] === 'Download', sheets.Catalogue.data[0].join());
run(`(function(){ const st = settings_(); st.payment = [{ name: 'Cash at pickup', available: true },
  { name: 'bKash', details: '01352679856 (personal, Send Money)', available: true }, { name: 'Nagad', details: '01700000000', available: false }];
  writeSettings_(st); })()`);
const gp = JSON.parse(run(`doGet({parameter:{action:'settings'}})`).body).settings;
check('page gets payment details of available methods only', JSON.stringify(gp.payment_details) === '{"bKash":"01352679856 (personal, Send Money)"}', JSON.stringify(gp.payment_details));
check('no google_form in the page settings', !('google_form' in gp));
const catText = ctx.UrlFetchApp.fetch().getContentText();
const grown = JSON.parse(catText); grown.items.find(i => i.id === 'EEE475-2019-20-pack').pages = 74;
ctx.UrlFetchApp.fetch = () => ({ getResponseCode: () => 200, getContentText: () => JSON.stringify(grown) });
run('syncNow()');
check('catalogue tab has the new page count', run('catalogueById_()')['EEE475-2019-20-pack'].pages === 74);

// ---- removeForm: the old form is unlinked and trashed, its properties dropped, only the hourly trigger left
ctx.__form = makeForm(); props.FORM_ID = 'F'; props.SUBJECT_ITEMS = '{}'; props.CHOICE_MAP = '{}';
let unlinked = false, trashed = '';
const realOpen = ctx.FormApp.openById;
ctx.FormApp.openById = () => Object.assign(Object.create(null), { removeDestination: () => { unlinked = true; } });
ctx.DriveApp = { getFileById: id => ({ setTrashed: v => { trashed = id + ':' + v; } }) };
const made = [];
ctx.ScriptApp = { getProjectTriggers: () => [], deleteTrigger() {}, newTrigger: name => { made.push(name); return chain(); } };
run('removeForm()');
check('form unlinked and trashed', unlinked && trashed === 'F:true');
check('form properties removed', !props.FORM_ID && !props.SUBJECT_ITEMS && !props.CHOICE_MAP);
check('only the hourly catalogue trigger is made', made.join() === 'syncNow', made.join());
ctx.FormApp.openById = realOpen; delete ctx.__form;
run('removeForm()'); // again, with no form: no error
check('removeForm is safe to run twice', true);

// ---- one web order mixing black and white and colour, with a mobile number
run(`(function(){ const st = settings_(); st.accepting_orders = true; st.hidden = { subjects: [], items: [] };
  st.print = [{ name: 'Black and white', price_per_page: 0.5, available: true }, { name: 'Colour', price_per_page: 3, available: true }];
  st.binding = [{ name: 'Stapled', price: 10, available: true }]; writeSettings_(st); })()`);
r = post({ ...order, print: 'Black and white', mobile: '01800000000', items: [
  { id: 'EEE475-2019-20-pack', copies: 1, print: 'Black and white' }, { id: 'EEE475-2019-20-pack', copies: 1, print: 'Colour' },
  { id: 'EEE443-2020-21-pack', copies: 2, print: 'Colour' }] });
const mixed = sheets.Orders.data.filter(x => x.length).slice(-3);
// 74 pages now: 74*0.5+10=47 ; 74*3+10=232 ; the third line is (pages*3+10) x 2
const mixedThird = (pagesOf('EEE443-2020-21-pack') * 3 + 10) * 2;
check('mixed order: a print type and price per line', r.ok && mixed.map(x => x[21] + ' ' + x[20]).join(',') === `Black and white 47,Colour 232,Colour ${mixedThird}`, mixed.map(x => x[21] + ' ' + x[20]).join(','));
check('mobile saved', mixed[0][22] === "'01800000000" && sheets.Orders.data[0][22] === 'Mobile');
check('no mobile: WhatsApp number used', post({ ...order, items: [{ id: 'EEE443-2020-21-pack', copies: 1 }] }).ok &&
  sheets.Orders.data.filter(x => x.length).slice(-1)[0][22] === "'01352679856");
check('bad mobile refused', /valid mobile/.test(post({ ...order, mobile: '12' }).error || ''));
check('a line with an unavailable print type refused', /print type/.test(post({ ...order, items: [{ id: 'EEE443-2020-21-pack', copies: 1, print: 'Gold' }] }).error || ''));

// ---- subject order: the page gets it
run(`(function(){ const st = settings_(); st.subject_order = ['EEE475', 'EEE443']; writeSettings_(st); })()`);
check('page gets the subject order', JSON.stringify(JSON.parse(run(`doGet({parameter:{action:'settings'}})`).body).settings.subject_order) === '["EEE475","EEE443"]');
ctx.__cache = {}; // the lockout test above left the admin locked
check('save refuses a malformed order', /subject order/.test(post({ action: 'adminSave', key, settings: Object.assign(run('settings_()'), { subject_order: 'x' }) }).error || ''));

// ---- the default order of the subjects on the page
const pageSort = () => JSON.parse(run(`doGet({parameter:{action:'settings'}})`).body).settings.default_sort;
check('default order is custom when never set', pageSort() === 'custom');
run(`(function(){ const st = settings_(); st.default_sort = 'name'; writeSettings_(st); })()`);
check('page gets the default order', pageSort() === 'name');
run(`(function(){ const st = settings_(); st.default_sort = 'shoe size'; writeSettings_(st); })()`);
check('an unknown default order reads as custom', pageSort() === 'custom');
check('save refuses an unknown default order', /default order/.test(post({ action: 'adminSave', key, settings: Object.assign(run('settings_()'), { default_sort: 'x' }) }).error || ''));
check('save accepts semester', post({ action: 'adminSave', key, settings: Object.assign(run('settings_()'), { default_sort: 'semester' }) }).ok === true && pageSort() === 'semester');
run(`(function(){ const st = settings_(); st.default_sort = 'custom'; writeSettings_(st); })()`);

// ---- paper order within a subject
run(`(function(){ const st = settings_(); st.item_order = { EEE475: ['EEE475-2019-20-pack', 'EEE475-2020-21-pack'] }; writeSettings_(st); })()`);
check('page gets the paper order', JSON.stringify(JSON.parse(run(`doGet({parameter:{action:'settings'}})`).body).settings.item_order) === '{"EEE475":["EEE475-2019-20-pack","EEE475-2020-21-pack"]}');
check('save refuses a malformed paper order', /paper order/.test(post({ action: 'adminSave', key, settings: Object.assign(run('settings_()'), { item_order: { EEE475: 'x' } }) }).error || ''));
check('settings without a paper order get an empty one', (() => { const st = run('settings_()'); return typeof st.item_order === 'object'; })());

// ---- a new subject stays hidden until it is saved on the admin page
{
  const Sh = sheets.Settings.data;
  ['known_subjects', 'known_items'].forEach(k => { const i = Sh.findIndex(r => r[0] === k); if (i > 0) Sh.splice(i, 1); });
  const st0 = run('settings_()');
  check('existing subjects count as seen', st0.known_subjects.length === JSON.parse(catalogue).subjects.length && sheets.Settings.data.some(r => r[0] === 'known_subjects'), JSON.stringify(st0.known_subjects));
  const withNew = JSON.parse(JSON.stringify(grown));
  withNew.subjects.push({ folder: 'EEE999-NEW', code: 'EEE999', short: 'NEW', title: 'New Subject' });
  withNew.items.push({ id: 'EEE999-2021-22-pack', subject: 'EEE999', session: '2021-22', document: 'Exam pack', detail: '', pages: 10, file: 'EEE999-NEW/NEW-2021-22-pack.pdf', printable: true });
  ctx.UrlFetchApp.fetch = () => ({ getResponseCode: () => 200, getContentText: () => JSON.stringify(withNew) });
  run('syncNow()');
  const st1 = run('settings_()');
  check('a new subject is not seen yet', !st1.known_subjects.includes('EEE999'));
  check('page settings carry the seen subjects', JSON.parse(run(`doGet({parameter:{action:'settings'}})`).body).settings.known_subjects.length === JSON.parse(catalogue).subjects.length);
  const newOrder = { ...order, items: [{ id: 'EEE999-2021-22-pack', copies: 1, print: 'Black and white' }] };
  check('a pack of a new subject cannot be ordered', /Unknown pack/.test(post(newOrder).error || ''));
  ctx.__cache = {};
  const L2 = post({ action: 'adminLoad', key });
  check('save refuses settings without the seen list', /seen subjects and papers/.test(post({ action: 'adminSave', key, settings: Object.assign({}, L2.settings, { known_subjects: undefined }) }).error || ''));
  post({ action: 'adminSave', key, settings: Object.assign({}, L2.settings, { known_subjects: L2.settings.known_subjects.concat('EEE999') }) });
  check('a seen subject whose paper is not seen yet: still hidden', /Unknown pack/.test(post(newOrder).error || ''));
  post({ action: 'adminSave', key, settings: Object.assign({}, L2.settings, { known_subjects: L2.settings.known_subjects.concat('EEE999'),
    known_items: L2.settings.known_items.concat('EEE999-2021-22-pack') }) });
  check('after the admin saves it, it can be ordered', post(newOrder).ok);
  // a new paper in a subject that is already shown
  withNew.items.push({ id: 'EEE475-2099-00-pack', subject: 'EEE475', session: '2099-00', document: 'Exam pack', detail: '', pages: 80, file: 'EEE475-RF/RF-2099-00-pack.pdf', printable: true });
  run('syncNow()');
  const rfNew = { ...order, items: [{ id: 'EEE475-2099-00-pack', copies: 1, print: 'Black and white' }] };
  check('a new paper of a shown subject stays hidden', /Unknown pack/.test(post(rfNew).error || '') &&
    !JSON.parse(run(`doGet({parameter:{action:'settings'}})`).body).settings.known_items.includes('EEE475-2099-00-pack'));
  check('existing packs count as seen', run('settings_()').known_items.includes('EEE475-2019-20-pack'));
}

// ---- settings.json on GitHub: written on save and by the hourly sync, skipped when unchanged
{
  const gh = { file: null, puts: 0 };
  const catFetch = ctx.UrlFetchApp.fetch;
  ctx.UrlFetchApp.fetch = (url, opt) => {
    if (!url.startsWith('https://api.github.com/')) return catFetch(url, opt);
    if (!opt || !opt.method) { // GET
      if (!gh.file) return { getResponseCode: () => 404, getContentText: () => '{}' };
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ sha: 'S' + gh.puts, content: Buffer.from(gh.file).toString('base64').replace(/(.{60})/g, '$1\n') }) };
    }
    const p = JSON.parse(opt.payload);
    gh.auth = opt.headers.Authorization; gh.sha = p.sha; gh.branch = p.branch;
    gh.file = Buffer.from(p.content, 'base64').toString('utf8'); gh.puts++;
    return { getResponseCode: () => 201, getContentText: () => '{}' };
  };
  delete props.GITHUB_TOKEN;
  check('no token: nothing written', run('publishSettings_()') === 'no token' && gh.puts === 0);
  props.GITHUB_TOKEN = 'ghp_test';
  check('first write creates settings.json on main', run('publishSettings_()') === 'published' && gh.puts === 1 && gh.branch === 'main' && !gh.sha && gh.auth === 'Bearer ghp_test');
  const pub = JSON.parse(gh.file);
  check('settings.json holds the page settings, not the sheet link or key', Array.isArray(pub.print) && pub.subject_order && !('sheet' in pub) && !gh.file.includes('abcd1234ef567890'));
  check('unchanged settings are not written again', run('publishSettings_()') === 'unchanged' && gh.puts === 1);
  ctx.__cache = {};
  const L3 = post({ action: 'adminLoad', key });
  const S3 = post({ action: 'adminSave', key, settings: Object.assign({}, L3.settings, { price_note: 'New note ৳' }) });
  check('a save publishes the change (with the old sha)', S3.published === 'published' && gh.puts === 2 && gh.sha === 'S1' && JSON.parse(gh.file).price_note === 'New note ৳', S3.published);
  run('syncNow()');
  check('the hourly sync does not write when nothing changed', gh.puts === 2);
  delete props.GITHUB_TOKEN;
}
// ---- the report form's "Which paper?" list follows the website
{
  ctx.UrlFetchApp.fetch = () => ({ getResponseCode: () => 200, getContentText: () => catalogue });
  const f = makeForm();
  f.addTextItem().setTitle('Question part');
  f.addListItem().setTitle('Which paper?').setChoiceValues(['EEE475 RF 2020-21', 'Other']);
  ctx.__form = f;
  delete props.REPORT_FORM_ID;
  check('no report form set: nothing done', run('syncReportForm_(fetchCatalogue_(), settings_())') === 'no form');
  props.REPORT_FORM_ID = 'F';
  const cat = JSON.parse(catalogue);
  run(`(function(){ const st = settings_(); st.hidden = { subjects: [], items: ['EEE475-2019-20-pack', 'EEE475-2019-20-question-paper', 'EEE475-2019-20-answers-pack'] };
    st.known_subjects = ${JSON.stringify(cat.subjects.map(s => s.code))}; st.known_items = ${JSON.stringify(cat.items.map(i => i.id))};
    st.subject_order = ['EEE475', 'EEE329']; st.item_order = {}; writeSettings_(st); })()`);
  check('the list is updated', run('syncReportForm_(fetchCatalogue_(), settings_())') === 'updated');
  const list = f.items.find(i => i.__t.title === 'Which paper?').__t.choices;
  check('RF first, formula summary and analysis, then newest paper first, Bangla after its paper', list.slice(0, 6).join('|') === 'EEE475 RF formula summary|EEE475 RF question analysis|EEE475 RF 2021-22|EEE475 RF 2020-21|EEE475 RF 2020-21 (Bangla)|EEE475 RF 2018-19', list.slice(0, 6).join('|'));
  check('a hidden paper is left out', !list.includes('EEE475 RF 2019-20'));
  check('then COM, then the other subjects; Other last', list[list.findIndex(x => x.startsWith('EEE329'))].startsWith('EEE329 COM') &&
    list.findIndex(x => x.startsWith('EEE329')) < list.findIndex(x => x.startsWith('EEE337')) && list[list.length - 1] === 'Other', list.join('|'));
  check('each session once (question paper merged)', new Set(list).size === list.length);
  check('unchanged list is not written again', run('syncReportForm_(fetchCatalogue_(), settings_())') === 'unchanged');
  ctx.__cache = {};
  const L4 = post({ action: 'adminLoad', key });
  const S4 = post({ action: 'adminSave', key, settings: Object.assign({}, L4.settings, { hidden: { subjects: ['EEE475'], items: [] } }) });
  check('an admin save updates the form', S4.report_form === 'updated' && !f.items.find(i => i.__t.title === 'Which paper?').__t.choices.some(x => x.startsWith('EEE475')), S4.report_form);
  run('syncNow()');
  check('the hourly sync keeps it (unchanged)', run('syncReportForm_(fetchCatalogue_(), settings_())') === 'unchanged');
  f.addTextItem().setTitle('Screenshot sent on WhatsApp? (write: screenshot sent)');
  run('updateReportFormText()');
  check('polite title, description and screenshot question', f.header.title === 'Found a mistake? — Study Notes' &&
    f.header.description.startsWith('কোনো ভুল') && f.items.some(i => i.__t.title === 'WhatsApp-এ স্ক্রিনশট পাঠিয়ে থাকলে লিখুন: screenshot sent'));
  check('paper list untouched by the text update', f.items.find(i => i.__t.title === 'Which paper?').__t.choices.length > 3);
  delete props.REPORT_FORM_ID; delete ctx.__form;
}
console.log(fail ? fail + " FAILED" : "ALL PASS"); process.exitCode = fail ? 1 : 0;
