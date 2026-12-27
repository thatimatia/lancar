'use strict';
// Lançar - app pessoal. Todos os dados ficam no IndexedDB deste aparelho.

const QUEM = ['Eu', 'Aflio', '50/50'];
const MEIOS = ['Santander', 'Nubank', 'Neon', 'Mercado Pago', 'Inter', 'PAN', 'Pix/Débito'];
const $ = (id) => document.getElementById(id);
const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

let db = null;
let lanc = [];
let cfg = { atalhos: [], fixos: [], parcelas: {}, salario: null, saldo: null, lastBackup: null };
let sel = { quem: 'Eu', meio: 'Santander' };
let mesView = ym(new Date());

/* ---------- utilidades ---------- */
function pad(n) { return String(n).padStart(2, '0'); }
function ym(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1); }
function hojeISO() { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function addMes(chave, n) { const [a, m] = chave.split('-').map(Number); return ym(new Date(a, m - 1 + n, 1)); }
function parseValor(s) {
  if (s == null) return NaN;
  let t = String(s).trim().replace(/[R$\s]/g, '');
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  const n = parseFloat(t);
  return isFinite(n) ? n : NaN;
}
function r2(n) { return Math.round(n * 100) / 100; }
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), 2200); }
function el(tag, props, ...kids) {
  const e = document.createElement(tag);
  if (props) for (const k in props) { if (k === 'class') e.className = props[k]; else e[k] = props[k]; }
  for (const c of kids) if (c != null) e.append(c);
  return e;
}
function confirmar(msg) {
  return new Promise((res) => {
    $('dlg-msg').textContent = msg;
    const d = $('dlg');
    const fim = (v) => { d.close(); $('dlg-sim').onclick = null; $('dlg-nao').onclick = null; res(v); };
    $('dlg-sim').onclick = () => fim(true);
    $('dlg-nao').onclick = () => fim(false);
    d.showModal();
  });
}
function nomeMes(chave) {
  const [a, m] = chave.split('-').map(Number);
  return new Date(a, m - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
}

/* ---------- armazenamento (IndexedDB) ---------- */
function abrir() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('lancar', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('lanc', { keyPath: 'id' }); r.result.createObjectStore('cfg'); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const store = (n, m) => db.transaction(n, m || 'readonly').objectStore(n);
async function carregar() {
  lanc = await req(store('lanc').getAll());
  const c = await req(store('cfg').get('cfg'));
  if (c) cfg = Object.assign(cfg, c);
}
const salvarCfg = () => req(store('cfg', 'readwrite').put(cfg, 'cfg'));
const salvarLanc = (o) => req(store('lanc', 'readwrite').put(o));
const apagarLanc = (id) => req(store('lanc', 'readwrite').delete(id));
const limparTudo = async () => { await req(store('lanc', 'readwrite').clear()); await req(store('cfg', 'readwrite').clear()); };

/* ---------- competência ---------- */
// parcelas de um lançamento por mês: [{mes, valor}]
function cronograma(l) {
  const n = l.parcelas || 1;
  const base = l.data.slice(0, 7);
  const p = r2(l.valor / n);
  const out = [];
  let acum = 0;
  for (let i = 0; i < n; i++) {
    const v = i === n - 1 ? r2(l.valor - acum) : p;
    acum = r2(acum + v);
    out.push({ mes: addMes(base, i), valor: v });
  }
  return out;
}
function doMes(chave) {
  const itens = [];
  for (const l of lanc) for (const c of cronograma(l)) if (c.mes === chave) itens.push({ l, valor: c.valor });
  return itens;
}
function parteAflio(l, v) { return l.quem === 'Aflio' ? v : l.quem === '50/50' ? r2(v / 2) : 0; }

/* ---------- tela Lançar ---------- */
function chips(box, lista, atual, onPick) {
  box.replaceChildren();
  for (const t of lista) {
    const b = el('button', { type: 'button', class: 'chip' + (t === atual ? ' sel' : '') }, t);
    b.onclick = () => { onPick(t); chips(box, lista, t, onPick); };
    box.append(b);
  }
}
function desenharLancar() {
  chips($('quem'), QUEM, sel.quem, (t) => { sel.quem = t; });
  chips($('meio'), MEIOS, sel.meio, (t) => { sel.meio = t; });
  const box = $('atalhos');
  box.replaceChildren();
  if (!cfg.atalhos.length) box.append(el('span', { class: 'dica' }, 'Sem atalhos ainda. Importe o arquivo inicial em Ajustes.'));
  for (const a of cfg.atalhos) {
    const b = el('button', { type: 'button', class: 'chip' }, a.nome);
    b.onclick = () => {
      $('desc').value = a.nome;
      if (QUEM.includes(a.quem)) sel.quem = a.quem;
      if (MEIOS.includes(a.meio)) sel.meio = a.meio;
      if (!$('valor').value && a.valor) $('valor').value = String(a.valor).replace('.', ',');
      chips($('quem'), QUEM, sel.quem, (t) => { sel.quem = t; });
      chips($('meio'), MEIOS, sel.meio, (t) => { sel.meio = t; });
      $('valor').focus();
    };
    box.append(b);
  }
  const dl = $('sugestoes');
  dl.replaceChildren();
  const vistos = new Set();
  for (const l of lanc.slice().reverse()) { if (!vistos.has(l.desc) && vistos.size < 60) { vistos.add(l.desc); dl.append(el('option', { value: l.desc })); } }
  const aviso = $('aviso-backup');
  const dias = cfg.lastBackup ? (Date.now() - cfg.lastBackup) / 86400000 : Infinity;
  if (lanc.length && dias > 7) { aviso.hidden = false; aviso.textContent = cfg.lastBackup ? 'Último backup há ' + Math.floor(dias) + ' dias. Faça um em Ajustes.' : 'Você ainda não fez backup. Faça um em Ajustes.'; }
  else aviso.hidden = true;
}
function dicaParcela() {
  const v = parseValor($('valor').value), n = Number($('parcelas').value);
  $('dica-parcela').textContent = n > 1 && v > 0 ? 'Valor TOTAL da compra. Parcela de ' + BRL.format(r2(v / n)) + ' x ' + n + '.' : '';
}
async function salvar() {
  const valor = parseValor($('valor').value);
  const desc = $('desc').value.trim();
  if (!(valor > 0)) { toast('Informe o valor'); $('valor').focus(); return; }
  if (!desc) { toast('Informe a descrição'); $('desc').focus(); return; }
  const o = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    criado: Date.now(),
    data: $('data').value || hojeISO(),
    valor: r2(valor), desc, quem: sel.quem, meio: sel.meio, parcelas: Number($('parcelas').value) || 1,
  };
  await salvarLanc(o);
  lanc.push(o);
  $('valor').value = ''; $('desc').value = ''; $('parcelas').value = '1'; $('data').value = hojeISO();
  dicaParcela();
  desenharLancar();
  toast('Salvo: ' + BRL.format(o.valor) + ' - ' + o.desc);
}

/* ---------- tela Lista ---------- */
function desenharLista() {
  const box = $('lista');
  box.replaceChildren();
  if (!lanc.length) { box.append(el('p', { class: 'dica' }, 'Nada lançado ainda.')); return; }
  const ord = lanc.slice().sort((a, b) => (b.data + b.criado).localeCompare(a.data + a.criado)).slice(0, 80);
  let dia = '';
  for (const l of ord) {
    if (l.data !== dia) {
      dia = l.data;
      const d = new Date(dia + 'T12:00:00');
      box.append(el('div', { class: 'dia' }, d.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' })));
    }
    const extra = l.parcelas > 1 ? ' - ' + l.parcelas + 'x de ' + BRL.format(r2(l.valor / l.parcelas)) : '';
    const rm = el('button', { type: 'button', 'aria-label': 'Apagar' }, 'Apagar');
    rm.onclick = async () => {
      if (!(await confirmar('Apagar "' + l.desc + '" de ' + BRL.format(l.valor) + '?'))) return;
      await apagarLanc(l.id);
      lanc = lanc.filter((x) => x.id !== l.id);
      desenharLista(); desenharLancar();
      toast('Apagado');
    };
    box.append(el('div', { class: 'item' },
      el('div', { class: 't' }, el('b', null, l.desc), el('small', null, l.quem + ' - ' + l.meio + extra)),
      el('div', { class: 'v' }, BRL.format(l.valor), el('br'), rm)));
  }
}

/* ---------- tela Resumo ---------- */
function linhaR(rot, val, cls) {
  return el('div', { class: 'linha-r' + (cls ? ' ' + cls : '') }, el('span', null, rot), el('span', { class: val < 0 ? 'neg' : '' }, BRL.format(val)));
}
function desenharResumo() {
  $('mes-titulo').textContent = nomeMes(mesView);
  const box = $('resumo');
  box.replaceChildren();
  const itens = doMes(mesView);
  const lancado = r2(itens.reduce((s, i) => s + i.valor, 0));
  const aflio = r2(itens.reduce((s, i) => s + parteAflio(i.l, i.valor), 0));
  const parcSeed = Number(cfg.parcelas[mesView] || 0);
  const fixos = r2(cfg.fixos.reduce((s, f) => s + Number(f.valor || 0), 0));
  const comprometido = r2(lancado + parcSeed + fixos);
  const bloco = el('div', { class: 'bloco' });
  bloco.append(linhaR('Lançado pelo app (neste mês)', lancado));
  bloco.append(linhaR('Parcelas já contratadas antes', parcSeed));
  bloco.append(linhaR('Fixos (média)', fixos));
  bloco.append(linhaR('Comprometido', comprometido, 'total'));
  box.append(bloco);
  if (cfg.salario) {
    const b2 = el('div', { class: 'bloco' });
    b2.append(linhaR('Salário esperado', cfg.salario));
    b2.append(linhaR('Livre do mês', r2(cfg.salario - comprometido), 'total'));
    if (cfg.saldo != null && mesView === ym(new Date())) b2.append(linhaR('Livre + saldo de hoje', r2(cfg.saldo + cfg.salario - comprometido)));
    box.append(b2);
  } else box.append(el('p', { class: 'dica' }, 'Informe o salário em Ajustes para ver o livre do mês.'));
  const b3 = el('div', { class: 'bloco' });
  b3.append(linhaR('Aflio me deve (lançado neste mês)', aflio, 'total'));
  b3.append(el('p', { class: 'dica' }, 'Aflio = tudo que é dele + metade do 50/50.'));
  box.append(b3);
}

/* ---------- tela Ajustes ---------- */
function fmtInput(n) { return n == null ? '' : String(n).replace('.', ','); }
function desenharAjustes() {
  $('cfg-salario').value = fmtInput(cfg.salario);
  $('cfg-saldo').value = fmtInput(cfg.saldo);
  const box = $('fixos');
  box.replaceChildren();
  if (!cfg.fixos.length) box.append(el('p', { class: 'dica' }, 'Nenhum fixo ainda.'));
  cfg.fixos.forEach((f, i) => {
    const rm = el('button', { type: 'button' }, 'Remover');
    rm.onclick = async () => { cfg.fixos.splice(i, 1); await salvarCfg(); desenharAjustes(); };
    box.append(el('div', { class: 'item' }, el('div', { class: 't' }, el('b', null, f.nome)), el('div', { class: 'v' }, BRL.format(f.valor), el('br'), rm)));
  });
  if (navigator.storage && navigator.storage.estimate) {
    navigator.storage.estimate().then((e) => { $('armaz').textContent = lanc.length + ' lançamentos guardados. Espaço usado: ' + Math.round((e.usage || 0) / 1024) + ' KB.'; }).catch(() => {});
  }
}
function baixar(nome, texto, tipo) {
  const url = URL.createObjectURL(new Blob([texto], { type: tipo }));
  const a = el('a', { href: url, download: nome });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
function lerArquivo(f) { return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsText(f); }); }
function stamp() { const d = new Date(); return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '_' + pad(d.getHours()) + pad(d.getMinutes()); }

async function backupJSON() {
  baixar('lancar_backup_' + stamp() + '.json', JSON.stringify({ tipo: 'lancar-backup', versao: 1, cfg, lanc }, null, 1), 'application/json');
  cfg.lastBackup = Date.now(); await salvarCfg(); desenharLancar();
  toast('Backup gerado');
}
function backupCSV() {
  const linhas = ['data;descricao;valor_total;parcelas;valor_parcela;quem;meio'];
  for (const l of lanc.slice().sort((a, b) => a.data.localeCompare(b.data))) {
    const d = l.data.split('-').reverse().join('/');
    const f = (n) => String(n).replace('.', ',');
    linhas.push([d, '"' + l.desc.replace(/"/g, '""') + '"', f(l.valor), l.parcelas, f(r2(l.valor / l.parcelas)), l.quem, l.meio].join(';'));
  }
  baixar('lancar_lancamentos_' + stamp() + '.csv', '\ufeff' + linhas.join('\r\n'), 'text/csv');
  toast('CSV gerado');
}
async function restaurar(f) {
  try {
    const j = JSON.parse(await lerArquivo(f));
    if (j.tipo !== 'lancar-backup') throw new Error('arquivo');
    const ids = new Set(lanc.map((l) => l.id));
    let novos = 0;
    for (const l of j.lanc || []) if (!ids.has(l.id)) { await salvarLanc(l); lanc.push(l); novos++; }
    if (j.cfg) { cfg = Object.assign(cfg, j.cfg); await salvarCfg(); }
    desenharTudo();
    toast('Restaurado: ' + novos + ' lançamentos novos');
  } catch (e) { toast('Arquivo de backup inválido'); }
}
async function importarSeed(f) {
  try {
    const j = JSON.parse(await lerArquivo(f));
    if (j.tipo !== 'lancar-seed') throw new Error('arquivo');
    if (Array.isArray(j.atalhos)) cfg.atalhos = j.atalhos;
    if (Array.isArray(j.fixos)) cfg.fixos = j.fixos;
    if (j.parcelas && typeof j.parcelas === 'object') cfg.parcelas = j.parcelas;
    if (j.salario != null) cfg.salario = j.salario;
    await salvarCfg();
    desenharTudo();
    toast('Arquivo inicial importado');
  } catch (e) { toast('Arquivo inicial inválido'); }
}

/* ---------- navegação e eventos ---------- */
function desenharTudo() { desenharLancar(); desenharLista(); desenharResumo(); desenharAjustes(); }
function ir(v) {
  for (const s of document.querySelectorAll('.view')) s.hidden = s.id !== 'v-' + v;
  for (const b of document.querySelectorAll('nav button')) b.classList.toggle('ativo', b.dataset.v === v);
  if (v === 'lista') desenharLista();
  if (v === 'resumo') desenharResumo();
  if (v === 'ajustes') desenharAjustes();
  window.scrollTo(0, 0);
}

async function iniciar() {
  const sp = $('parcelas');
  for (let i = 1; i <= 24; i++) sp.append(el('option', { value: String(i) }, i === 1 ? 'À vista' : i + 'x'));
  $('data').value = hojeISO();
  for (const b of document.querySelectorAll('nav button')) b.onclick = () => ir(b.dataset.v);
  $('salvar').onclick = salvar;
  $('valor').oninput = dicaParcela;
  $('parcelas').onchange = dicaParcela;
  $('mes-ant').onclick = () => { mesView = addMes(mesView, -1); desenharResumo(); };
  $('mes-prox').onclick = () => { mesView = addMes(mesView, 1); desenharResumo(); };
  $('cfg-salvar').onclick = async () => {
    const s = parseValor($('cfg-salario').value), d = parseValor($('cfg-saldo').value);
    cfg.salario = isNaN(s) ? null : s; cfg.saldo = isNaN(d) ? null : d;
    await salvarCfg(); toast('Salvo'); desenharResumo();
  };
  $('fixo-add').onclick = async () => {
    const nome = $('fixo-nome').value.trim(), v = parseValor($('fixo-valor').value);
    if (!nome || !(v >= 0)) { toast('Informe nome e valor'); return; }
    cfg.fixos.push({ nome, valor: r2(v) }); await salvarCfg();
    $('fixo-nome').value = ''; $('fixo-valor').value = ''; desenharAjustes();
  };
  $('bk-json').onclick = backupJSON;
  $('bk-csv').onclick = backupCSV;
  $('bk-in').onchange = (e) => { if (e.target.files[0]) restaurar(e.target.files[0]); e.target.value = ''; };
  $('seed-in').onchange = (e) => { if (e.target.files[0]) importarSeed(e.target.files[0]); e.target.value = ''; };
  $('apagar').onclick = async () => {
    if (!(await confirmar('Apagar TODOS os lançamentos e ajustes deste celular? Faça backup antes.'))) return;
    await limparTudo(); lanc = []; cfg = { atalhos: [], fixos: [], parcelas: {}, salario: null, saldo: null, lastBackup: null };
    desenharTudo(); toast('Tudo apagado');
  };
  desenharTudo();
  try {
    db = await abrir();
    await carregar();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  } catch (e) { toast('Não consegui abrir o armazenamento do navegador'); }
  desenharTudo();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
iniciar();
