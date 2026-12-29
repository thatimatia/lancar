'use strict';
// Lançar v2 - app pessoal. Todos os dados ficam no IndexedDB deste aparelho.
// A planilha v16 é a fonte da verdade: o app a importa (.xlsx) e exporta CSV do que foi lançado aqui.

const MEIOS = ['Santander', 'Nubank', 'Neon', 'Mercado Pago', 'Inter', 'PAN', 'Pix/Débito'];
const QUEM_RAPIDO = ['Eu', 'Aflio', '50/50 com Aflio'];
const MES_ABR = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const $ = (id) => document.getElementById(id);
const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const NUM = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

let db = null;
let lanc = []; // lançamentos feitos no app
let cfg = novoCfg();
let sel = { quem: 'Eu', meio: 'Santander', modo: 'Gasto', acerto: 'Aflio' };
let ui = { de: null, ate: null, visao: 'caixa', pessoa: null, pcPessoa: '__todos', abertos: {} };

function novoCfg() {
  return { atalhos: [], fixos: [], parcelas: {}, salario: null, gastoNovo: null, saldo: null, lastBackup: null,
    base: null, extraPessoas: [], aberturaApp: {}, regrasApp: {} };
}

/* ---------- utilidades ---------- */
function pad(n) { return String(n).padStart(2, '0'); }
function ym(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1); }
function hojeISO() { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function hojeYM() { return ym(new Date()); }
function addMes(chave, n) { const [a, m] = chave.split('-').map(Number); return ym(new Date(a, m - 1 + n, 1)); }
function rotMes(chave) { const [a, m] = chave.split('-'); return MES_ABR[Number(m) - 1] + '/' + a.slice(2); }
function parseValor(s) {
  if (s == null) return NaN;
  let t = String(s).trim().replace(/[R$\s]/g, '');
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  const n = parseFloat(t);
  return isFinite(n) ? n : NaN;
}
function r2(n) { return Math.round(n * 100) / 100; }
function norm(s) { return String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim(); }
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), 2600); }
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
function money(v) { return BRL.format(r2(v)); }
function ddmm(iso) { return iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) : ''; }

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
  if (c) cfg = Object.assign(novoCfg(), c);
  for (const l of lanc) { if (!l.regra) l.regra = l.quem === '50/50' ? '50/50 com Aflio' : (l.quem || 'Eu'); }
}
const salvarCfg = () => (db ? req(store('cfg', 'readwrite').put(cfg, 'cfg')) : Promise.resolve());
const salvarLanc = (o) => (db ? req(store('lanc', 'readwrite').put(o)) : Promise.resolve());
const apagarLanc = (id) => (db ? req(store('lanc', 'readwrite').delete(id)) : Promise.resolve());
const limparTudo = async () => { await req(store('lanc', 'readwrite').clear()); await req(store('cfg', 'readwrite').clear()); };

/* ---------- pessoas e regras ---------- */
function pessoasLista() {
  const base = cfg.base ? cfg.base.pessoas.slice() : ['Eu', 'Aflio'];
  for (const p of cfg.extraPessoas) if (!base.includes(p)) base.push(p);
  return base;
}
function regrasMapa() {
  const m = {};
  m['Eu'] = { Eu: 1 }; m['Aflio'] = { Aflio: 1 }; m['50/50 com Aflio'] = { Eu: 0.5, Aflio: 0.5 };
  if (cfg.base) for (const n in cfg.base.regras) m[n] = cfg.base.regras[n].p;
  for (const n in cfg.regrasApp) m[n] = cfg.regrasApp[n];
  return m;
}
function regrasOrdem() {
  const o = QUEM_RAPIDO.slice();
  if (cfg.base) for (const n of cfg.base.regrasOrd) if (!o.includes(n)) o.push(n);
  for (const n in cfg.regrasApp) if (!o.includes(n)) o.push(n);
  return o;
}
let _rm = null;
function partes(regra, valor) { // {pessoa: valor}
  if (!_rm) _rm = regrasMapa();
  const r = _rm[regra];
  const out = {};
  if (!r) return out;
  for (const p in r) out[p] = valor * r[p];
  return out;
}
function invalidarCache() { _rm = null; _mv = null; }

/* ---------- competência dos lançamentos do app ---------- */
function cronograma(l) {
  const n = l.parcelas || 1;
  const base = l.data.slice(0, 7);
  const p = r2(l.valor / n);
  const out = [];
  let acum = 0;
  for (let i = 0; i < n; i++) {
    const v = i === n - 1 ? r2(l.valor - acum) : p;
    acum = r2(acum + v);
    out.push({ mes: addMes(base, i), valor: v, n: i + 1 });
  }
  return out;
}

/* ---------- movimentos (tudo que gera saída) ---------- */
let _mv = null;
function movimentos() {
  if (_mv) return _mv;
  const out = [];
  const B = cfg.base;
  if (B) {
    const real = new Set();
    for (const l of B.lanc) {
      if (!l.fatura) continue;
      real.add(l.banco + '|' + l.fatura);
      out.push({ mes: l.fatura, data: l.data, desc: l.desc, valor: l.valor, regra: l.resp, fonte: 'cartão', banco: l.banco, parcela: l.parcela, prev: false });
    }
    for (const c of B.contas) {
      if (norm(c.tipo) !== 'saida') continue;
      out.push({ mes: c.data.slice(0, 7), data: c.data, desc: c.desc, valor: c.valor, regra: c.resp, fonte: 'conta', banco: c.conta, prev: false });
    }
    for (const p of B.parcelas) {
      for (const m in p.meses) {
        if (real.has(p.banco + '|' + m)) continue; // a fatura real desse mês já foi lançada
        out.push({ mes: m, data: m + '-01', desc: p.desc, valor: p.meses[m], regra: p.resp, fonte: 'parcela', banco: p.banco, prev: true });
      }
    }
  } else {
    for (const m in cfg.parcelas) out.push({ mes: m, data: m + '-01', desc: 'Parcelas já contratadas', valor: Number(cfg.parcelas[m]), regra: 'Eu', fonte: 'parcela', banco: '', prev: true });
  }
  for (const l of lanc) {
    if (l.tipo === 'acerto') continue;
    for (const c of cronograma(l)) {
      out.push({ mes: c.mes, data: l.data, desc: l.desc + (l.parcelas > 1 ? ' (' + c.n + '/' + l.parcelas + ')' : ''), valor: c.valor, regra: l.regra, fonte: 'app', banco: l.meio, prev: false });
    }
  }
  _mv = out;
  return out;
}
function entradas() { // dinheiro que entrou (Contas, tipo Entrada, e acertos lançados no app)
  const out = cfg.base ? cfg.base.contas.filter((c) => norm(c.tipo) === 'entrada').map((c) => ({
    mes: c.data.slice(0, 7), data: c.data, desc: c.desc, valor: c.valor, cat: c.cat, acertoDe: c.acertoDe,
    acerto: norm(c.cat) === 'acerto' && !!c.acertoDe,
  })) : [];
  for (const l of lanc) if (l.tipo === 'acerto') out.push({ mes: l.data.slice(0, 7), data: l.data, desc: l.desc, valor: l.valor, cat: 'Acerto', acertoDe: l.acertoDe, acerto: true });
  return out;
}
function limiteReal() { // a partir daqui os meses são estimativa
  let ult = '';
  if (cfg.base) for (const c of cfg.base.contas) { const m = c.data.slice(0, 7); if (m > ult) ult = m; }
  const h = hojeYM();
  return ult > h ? ult : h;
}
function fixosTotal() { return r2(cfg.fixos.reduce((s, f) => s + Number(f.valor || 0), 0)); }
function todosMeses() {
  let min = null, max = null;
  const ver = (m) => { if (!m) return; if (!min || m < min) min = m; if (!max || m > max) max = m; };
  for (const m of movimentos()) ver(m.mes);
  for (const e of entradas()) ver(e.mes);
  ver(hojeYM());
  if (cfg.base) ver(addMes(hojeYM(), 12));
  const out = [];
  for (let m = min; m <= max; m = addMes(m, 1)) out.push(m);
  return out;
}

/* ---------- tela Lançar ---------- */
function chips(box, lista, atual, onPick) {
  box.replaceChildren();
  for (const t of lista) {
    const b = el('button', { type: 'button', class: 'chip' + (t === atual ? ' sel' : '') }, t);
    b.onclick = () => { onPick(t); chips(box, lista, t, onPick); };
    box.append(b);
  }
}
function desenharQuem() {
  chips($('quem'), QUEM_RAPIDO, sel.quem, (t) => { sel.quem = t; $('quem-mais').value = ''; });
  const s = $('quem-mais');
  s.replaceChildren(el('option', { value: '' }, 'Outra regra…'));
  for (const n of regrasOrdem()) if (!QUEM_RAPIDO.includes(n)) s.append(el('option', { value: n }, n));
  s.value = QUEM_RAPIDO.includes(sel.quem) ? '' : sel.quem;
  s.onchange = () => {
    if (s.value) { sel.quem = s.value; chips($('quem'), QUEM_RAPIDO, sel.quem, (t) => { sel.quem = t; s.value = ''; }); }
  };
}
function aplicarModo() {
  const ac = sel.modo === 'Acerto';
  $('bx-atalhos').hidden = ac; $('bx-quem').hidden = ac; $('parcelas').closest('label').hidden = ac; $('dica-parcela').hidden = ac;
  $('bx-acerto').hidden = !ac;
  $('meio-rot').textContent = ac ? 'Conta que recebeu' : 'Meio';
  $('salvar').textContent = ac ? 'Salvar acerto' : 'Salvar';
  $('desc').placeholder = ac ? 'Opcional (ex.: Pix de dezembro)' : 'Onde / o quê';
  chips($('ac-pessoa'), pessoasLista().filter((p) => p !== 'Eu'), sel.acerto, (t) => { sel.acerto = t; });
}
function desenharLancar() {
  chips($('modo'), ['Gasto', 'Acerto'], sel.modo, (t) => { sel.modo = t; aplicarModo(); });
  aplicarModo();
  desenharQuem();
  chips($('meio'), MEIOS, sel.meio, (t) => { sel.meio = t; });
  const box = $('atalhos');
  box.replaceChildren();
  if (!cfg.atalhos.length) box.append(el('span', { class: 'dica' }, 'Sem atalhos ainda. Importe o arquivo inicial em Mais > Ajustes.'));
  for (const a of cfg.atalhos) {
    const b = el('button', { type: 'button', class: 'chip' }, a.nome);
    b.onclick = () => {
      $('desc').value = a.nome;
      const q = a.quem === '50/50' ? '50/50 com Aflio' : a.quem;
      if (q && regrasMapa()[q]) sel.quem = q;
      if (MEIOS.includes(a.meio)) sel.meio = a.meio;
      if (!$('valor').value && a.valor) $('valor').value = String(a.valor).replace('.', ',');
      desenharQuem();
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
  const pend = lanc.filter((l) => !l.exportado).length;
  if (lanc.length && dias > 7) { aviso.hidden = false; aviso.textContent = cfg.lastBackup ? 'Último backup há ' + Math.floor(dias) + ' dias. Faça um em Mais > Ajustes.' : 'Você ainda não fez backup. Faça um em Mais > Ajustes.'; }
  else if (pend >= 30) { aviso.hidden = false; aviso.textContent = pend + ' lançamentos ainda não foram exportados para a planilha.'; }
  else aviso.hidden = true;
}
function dicaParcela() {
  const v = parseValor($('valor').value), n = Number($('parcelas').value);
  $('dica-parcela').textContent = n > 1 && v > 0 ? 'Valor TOTAL da compra. Parcela de ' + money(v / n) + ' x ' + n + '.' : '';
}
async function salvar() {
  const valor = parseValor($('valor').value);
  const desc = $('desc').value.trim();
  if (!(valor > 0)) { toast('Informe o valor'); $('valor').focus(); return; }
  if (sel.modo === 'Acerto') {
    const oa = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), criado: Date.now(), tipo: 'acerto',
      data: $('data').value || hojeISO(), valor: r2(valor), acertoDe: sel.acerto, regra: sel.acerto,
      desc: 'Acerto de ' + sel.acerto + (desc ? ' - ' + desc : ''), meio: sel.meio, parcelas: 1, exportado: null,
    };
    await salvarLanc(oa); lanc.push(oa); invalidarCache();
    $('valor').value = ''; $('desc').value = ''; $('data').value = hojeISO();
    desenharLancar();
    toast('Acerto salvo: ' + money(oa.valor) + ' de ' + oa.acertoDe);
    return;
  }
  if (!desc) { toast('Informe a descrição'); $('desc').focus(); return; }
  const o = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    criado: Date.now(),
    data: $('data').value || hojeISO(),
    valor: r2(valor), desc, regra: sel.quem, meio: sel.meio, parcelas: Number($('parcelas').value) || 1, exportado: null,
  };
  await salvarLanc(o);
  lanc.push(o);
  invalidarCache();
  $('valor').value = ''; $('desc').value = ''; $('parcelas').value = '1'; $('data').value = hojeISO();
  dicaParcela();
  desenharLancar();
  toast('Salvo: ' + money(o.valor) + ' - ' + o.desc);
}

/* ---------- tela Geral ---------- */
const VISOES = () => [['caixa', 'Caixa (bruto)'], ['Eu', 'Minha parte']].concat(pessoasLista().filter((p) => p !== 'Eu').map((p) => [p, p]));
function valorNaVisao(m, visao) {
  if (visao === 'caixa') return m.valor;
  return (partes(m.regra, m.valor)[visao]) || 0;
}
function mesGeral(mes, visao) {
  const itens = [];
  let saida = 0, entrada = 0;
  for (const m of movimentos()) {
    if (m.mes !== mes) continue;
    const v = valorNaVisao(m, visao);
    if (Math.abs(v) < 0.005) continue;
    saida += v; itens.push({ data: m.data, desc: m.desc, v, sub: m.fonte + (m.banco ? ' · ' + m.banco : '') + ' · ' + m.regra, prev: m.prev, sinal: -1 });
  }
  const lim = limiteReal();
  if (mes > lim) {
    const meu = visao === 'caixa' || visao === 'Eu';
    if (meu) {
      const fx = fixosTotal(), gn = Number(cfg.gastoNovo || 0);
      if (fx > 0) { saida += fx; itens.push({ data: mes + '-01', desc: 'Fixos (média)', v: fx, sub: 'estimativa', prev: true, sinal: -1 }); }
      if (gn > 0) { saida += gn; itens.push({ data: mes + '-01', desc: 'Gasto novo estimado', v: gn, sub: 'estimativa', prev: true, sinal: -1 }); }
      if (cfg.salario > 0) { entrada += cfg.salario; itens.push({ data: mes + '-01', desc: 'Salário esperado', v: cfg.salario, sub: 'estimativa', prev: true, sinal: 1 }); }
    }
  }
  for (const e of entradas()) {
    if (e.mes !== mes) continue;
    if (visao === 'caixa' || (visao === 'Eu' && !e.acerto) || (e.acerto && e.acertoDe === visao)) {
      entrada += e.valor; itens.push({ data: e.data, desc: e.desc, v: e.valor, sub: (e.acerto ? 'acerto de ' + e.acertoDe : e.cat || 'entrada'), prev: false, sinal: 1 });
    }
  }
  itens.sort((a, b) => b.v - a.v);
  return { saida, entrada, itens };
}
function desenharGeral() {
  const meses = todosMeses();
  const h = hojeYM();
  if (!ui.de) ui.de = meses[0];
  if (!ui.ate) ui.ate = meses[meses.length - 1];
  for (const [id, atual] of [['g-de', ui.de], ['g-ate', ui.ate]]) {
    const s = $(id);
    s.replaceChildren();
    for (const m of meses) s.append(el('option', { value: m }, rotMes(m)));
    s.value = meses.includes(atual) ? atual : meses[0];
  }
  ui.de = $('g-de').value; ui.ate = $('g-ate').value;
  chips($('g-visao'), VISOES().map((v) => v[1]), (VISOES().find((v) => v[0] === ui.visao) || VISOES()[0])[1], (t) => {
    ui.visao = VISOES().find((v) => v[1] === t)[0]; desenharGeral();
  });
  const corpo = $('g-corpo');
  corpo.replaceChildren();
  const caixa = ui.visao === 'caixa' || ui.visao === 'Eu';
  const lista = meses.filter((m) => m >= ui.de && m <= ui.ate);
  let acum = 0, tS = 0, tE = 0;
  const linhas = el('div', { class: 'bloco' });
  linhas.append(el('div', { class: 'mes-l mes-h' }, el('span', null, 'Mês'), el('span', null, caixa ? 'Saídas' : 'Parte dela'), el('span', null, caixa ? 'Entradas' : 'Pagou'), el('span', null, 'Acumulado')));
  for (const m of lista) {
    const g = mesGeral(m, ui.visao);
    const saldo = g.entrada - g.saida;
    acum += saldo; tS += g.saida; tE += g.entrada;
    const prev = m > limiteReal() || g.itens.some((i) => i.prev);
    const l = el('div', { class: 'mes-l' + (prev ? ' prev' : '') }, el('span', null, rotMes(m)), el('span', null, NUM.format(g.saida)), el('span', null, NUM.format(g.entrada)), el('span', { class: acum < 0 ? 'neg' : '' }, NUM.format(acum)));
    const chave = ui.visao + m;
    l.onclick = () => { ui.abertos[chave] = !ui.abertos[chave]; desenharGeral(); };
    linhas.append(l);
    if (ui.abertos[chave]) {
      const d = el('div', { class: 'det' });
      if (!g.itens.length) d.append(el('div', null, 'Sem itens.'));
      for (const i of g.itens) d.append(el('div', null, el('span', null, (i.data ? ddmm(i.data) + ' ' : '') + i.desc + (i.prev ? ' *' : ''), el('br'), el('small', null, i.sub)), el('span', { class: i.sinal > 0 ? 'pos' : '' }, (i.sinal > 0 ? '+' : '') + NUM.format(i.v))));
      linhas.append(d);
    }
  }
  const resumo = el('div', { class: 'bloco' });
  resumo.append(linhaR(caixa ? 'Saídas no período' : 'Parte dela no período', tS));
  resumo.append(linhaR(caixa ? 'Entradas no período' : 'Já pagou no período', tE));
  resumo.append(linhaR(caixa ? 'Livre no período' : 'Ainda a acertar (período)', caixa ? tE - tS : tS - tE, 'total'));
  if (caixa && cfg.saldo != null) resumo.append(linhaR('Com o saldo informado (' + money(cfg.saldo) + ')', cfg.saldo + tE - tS));
  if (!caixa) {
    const ab = aberturaDe(ui.visao);
    if (ab) resumo.append(linhaR('Abertura 30/11', ab));
  }
  corpo.append(resumo, linhas);
  corpo.append(el('p', { class: 'dica' }, '* previsto (parcelas, fixos, salário estimado). Toque no mês para ver os itens. As parcelas só entram para os bancos cuja fatura do mês ainda não foi lançada. Aflio, Tia Magna e os demais: escolha a pessoa em Visão.'));
  if (!cfg.base) corpo.append(el('p', { class: 'dica' }, 'Importe a planilha v16 em Mais > Ajustes para ver o histórico completo.'));
}
function linhaR(rot, val, cls) {
  return el('div', { class: 'linha-r' + (cls ? ' ' + cls : '') }, el('span', { class: 'rot' }, rot), el('span', { class: val < 0 ? 'neg' : '' }, money(val)));
}

/* ---------- tela Pessoas ---------- */
function aberturaDe(p) {
  if (cfg.aberturaApp[p] != null) return cfg.aberturaApp[p];
  return cfg.base && cfg.base.abertura[p] != null ? cfg.base.abertura[p] : 0;
}
function extrato(p) { // linhas para a pessoa
  const linhas = [];
  for (const m of movimentos()) {
    if (m.prev) continue;
    const v = (partes(m.regra, m.valor)[p]) || 0;
    if (Math.abs(v) < 0.005) continue;
    linhas.push({ data: m.data, desc: m.desc, v, sub: m.fonte + (m.banco ? ' · ' + m.banco : '') + ' · ' + m.regra });
  }
  for (const e of entradas()) if (e.acerto && e.acertoDe === p) linhas.push({ data: e.data, desc: e.desc, v: -e.valor, sub: 'acerto recebido' });
  linhas.sort((a, b) => a.data.localeCompare(b.data));
  return linhas;
}
function futuroPessoa(p) { // previsto por mês (parcelas)
  const por = {};
  for (const m of movimentos()) {
    if (!m.prev || m.fonte !== 'parcela') continue;
    const v = (partes(m.regra, m.valor)[p]) || 0;
    if (v > 0.005) por[m.mes] = (por[m.mes] || 0) + v;
  }
  return por;
}
function desenharPessoas() {
  const ps = pessoasLista();
  if (!ui.pessoa || !ps.includes(ui.pessoa)) ui.pessoa = ps.includes('Aflio') ? 'Aflio' : ps[0];
  chips($('p-chips'), ps, ui.pessoa, (t) => { ui.pessoa = t; desenharPessoas(); });
  const corpo = $('p-corpo');
  corpo.replaceChildren();
  const p = ui.pessoa;
  const ex = extrato(p);
  const compras = ex.filter((l) => l.v > 0).reduce((s, l) => s + l.v, 0);
  const acertos = -ex.filter((l) => l.v < 0).reduce((s, l) => s + l.v, 0);
  const ab = aberturaDe(p);
  const saldo = ab + compras - acertos;
  const card = el('div', { class: 'card-p' });
  card.append(el('div', { class: 'sub' }, p === 'Eu' ? 'Meus gastos' : 'Saldo a receber de ' + p));
  card.append(el('div', { class: 'big' + (saldo < 0 ? ' neg' : '') }, money(p === 'Eu' ? compras : saldo)));
  if (p !== 'Eu') {
    card.append(linhaR('Abertura (30/11)', ab));
    card.append(linhaR('+ Compras e pagamentos por ela', compras));
    card.append(linhaR('− Acertos recebidos', -acertos));
    const fut = futuroPessoa(p);
    const tf = Object.values(fut).reduce((s, v) => s + v, 0);
    if (tf > 0) card.append(linhaR('Parcelas ainda por vir (previsto)', tf));
    const ab2 = el('div', { class: 'linha' });
    const inp = el('input', { type: 'text', inputMode: 'decimal', placeholder: 'Abertura' });
    inp.value = String(ab).replace('.', ',');
    const bt = el('button', { type: 'button', class: 'mini txt' }, 'Salvar abertura');
    bt.onclick = async () => { const v = parseValor(inp.value); if (isNaN(v)) { toast('Valor inválido'); return; } cfg.aberturaApp[p] = r2(v); await salvarCfg(); desenharPessoas(); toast('Abertura salva'); };
    ab2.append(inp, bt);
    card.append(ab2);
  }
  corpo.append(card);
  const bl = el('div', { class: 'bloco' });
  bl.append(el('h3', null, 'Extrato'));
  if (!ex.length) bl.append(el('p', { class: 'dica' }, 'Sem movimentos.'));
  let run = ab;
  const comSaldo = ex.map((l) => { run += l.v; return Object.assign({ run }, l); });
  for (const l of comSaldo.slice().reverse().slice(0, 120)) {
    bl.append(el('div', { class: 'item' },
      el('div', { class: 't' }, el('b', null, ddmm(l.data) + ' ' + l.desc), el('small', null, l.sub)),
      el('div', { class: 'v' + (l.v < 0 ? ' pos' : '') }, (l.v < 0 ? '−' : '') + NUM.format(Math.abs(l.v)), p === 'Eu' ? null : el('br'), p === 'Eu' ? null : el('small', null, 'saldo ' + NUM.format(l.run)))));
  }
  corpo.append(bl);
}

/* ---------- tela Parcelamentos ---------- */
function listaParcelamentos() {
  const itens = [];
  const h = hojeYM();
  if (cfg.base) {
    for (const p of cfg.base.parcelas) {
      const meses = Object.keys(p.meses).sort();
      const rest = meses.filter((m) => m >= h);
      itens.push({ desc: p.desc, banco: p.banco, regra: p.resp, parcela: p.valorParc, meses: p.meses, rest: rest.length, restTotal: rest.reduce((s, m) => s + p.meses[m], 0), fim: meses.length ? meses[meses.length - 1] : null, origem: 'planilha' });
    }
  }
  for (const l of lanc) {
    if (!(l.parcelas > 1)) continue;
    const cr = cronograma(l);
    const meses = {};
    for (const c of cr) meses[c.mes] = c.valor;
    const rest = cr.filter((c) => c.mes >= h);
    itens.push({ desc: l.desc, banco: l.meio, regra: l.regra, parcela: cr[0].valor, meses, rest: rest.length, restTotal: rest.reduce((s, c) => s + c.valor, 0), fim: cr[cr.length - 1].mes, origem: 'app' });
  }
  return itens;
}
function desenharParcelas() {
  const itens = listaParcelamentos();
  const ps = pessoasLista();
  const opc = ['__todos'].concat(ps);
  if (!opc.includes(ui.pcPessoa)) ui.pcPessoa = '__todos';
  chips($('pc-chips'), opc.map((o) => (o === '__todos' ? 'Todas (bruto)' : o)), ui.pcPessoa === '__todos' ? 'Todas (bruto)' : ui.pcPessoa, (t) => { ui.pcPessoa = t === 'Todas (bruto)' ? '__todos' : t; desenharParcelas(); });
  const corpo = $('pc-corpo');
  corpo.replaceChildren();
  const f = ui.pcPessoa;
  const vis = [];
  for (const i of itens) {
    const fator = f === '__todos' ? 1 : ((partes(i.regra, 1)[f]) || 0);
    if (fator < 0.0005) continue;
    vis.push(Object.assign({ fator }, i));
  }
  if (!itens.length) { corpo.append(el('p', { class: 'dica' }, 'Nenhum parcelamento. Importe a planilha v16 ou lance uma compra parcelada.')); return; }
  const totRest = vis.reduce((s, i) => s + i.restTotal * i.fator, 0);
  const porMes = {};
  for (const i of vis) for (const m in i.meses) if (m >= hojeYM()) porMes[m] = (porMes[m] || 0) + i.meses[m] * i.fator;
  const resumo = el('div', { class: 'card-p' });
  resumo.append(el('div', { class: 'sub' }, f === '__todos' ? 'Ainda a pagar em parcelas (bruto)' : 'Parcelas ainda por vir de ' + f));
  resumo.append(el('div', { class: 'big' }, money(totRest)));
  const ms = Object.keys(porMes).sort();
  resumo.append(el('div', { class: 'sub' }, ms.slice(0, 6).map((m) => rotMes(m) + ' ' + NUM.format(porMes[m])).join(' · ') + (ms.length > 6 ? ' …' : '')));
  corpo.append(resumo);
  vis.sort((a, b) => (b.restTotal * b.fator) - (a.restTotal * a.fator));
  const bl = el('div', { class: 'bloco' });
  for (const i of vis) {
    bl.append(el('div', { class: 'item' },
      el('div', { class: 't' }, el('b', null, i.desc), el('small', null, (i.banco || '') + ' · ' + i.regra + (i.fim ? ' · até ' + rotMes(i.fim) : '') + ' · faltam ' + i.rest)),
      el('div', { class: 'v' }, money(i.restTotal * i.fator), el('br'), el('small', null, NUM.format(i.parcela * i.fator) + '/mês'))));
  }
  corpo.append(bl);
}

/* ---------- tela Regras ---------- */
function descRegra(p) {
  return Object.keys(p).filter((k) => p[k] > 0.0005).map((k) => k + ' ' + Math.round(p[k] * 1000) / 10 + '%').join(' · ') || 'sem divisão';
}
function slug(s) { return norm(s).replace(/[^a-z0-9]/g, ''); }
function desenharRegras() {
  const box = $('r-lista');
  box.replaceChildren();
  const m = regrasMapa();
  const bl = el('div', { class: 'bloco' });
  for (const n of regrasOrdem()) {
    if (!m[n]) continue;
    const app = !!cfg.regrasApp[n];
    const it = el('div', { class: 'item' }, el('div', { class: 't' }, el('b', null, n), el('small', null, descRegra(m[n]) + (app ? ' · criada no app' : ''))));
    if (app) {
      const rm = el('button', { type: 'button' }, 'Apagar');
      rm.onclick = async () => { if (!(await confirmar('Apagar a regra "' + n + '"?'))) return; delete cfg.regrasApp[n]; await salvarCfg(); invalidarCache(); desenharRegras(); desenharLancar(); };
      it.append(el('div', { class: 'v' }, rm));
    }
    bl.append(it);
  }
  box.append(bl);
  const pc = $('r-pcts');
  const guarda = {};
  for (const i of pc.querySelectorAll('input')) guarda[i.dataset.p] = i.value;
  pc.replaceChildren();
  for (const p of pessoasLista()) {
    const inp = el('input', { type: 'text', inputMode: 'decimal', placeholder: '0' });
    inp.dataset.p = p; inp.value = guarda[p] || '';
    inp.oninput = somaRegra;
    pc.append(el('label', { class: 'pct' }, el('span', null, p), inp, el('span', null, '%')));
  }
  somaRegra();
}
function lerRegra() {
  const p = {};
  for (const i of $('r-pcts').querySelectorAll('input')) { const v = parseValor(i.value); if (v > 0) p[i.dataset.p] = v / 100; }
  return p;
}
function somaRegra() {
  const s = Object.values(lerRegra()).reduce((a, b) => a + b, 0) * 100;
  $('r-soma').textContent = 'Soma: ' + (Math.round(s * 10) / 10) + '%' + (Math.abs(s - 100) < 0.05 ? ' ✓' : ' (precisa dar 100%)');
}
function sugerirNome() {
  const p = lerRegra();
  const n = Object.keys(p).map((k) => slug(k) + Math.round(p[k] * 100)).join('_');
  $('r-nome').value = n;
}
async function salvarRegra() {
  const nome = $('r-nome').value.trim();
  const p = lerRegra();
  const s = Object.values(p).reduce((a, b) => a + b, 0);
  if (!nome) { toast('Dê um nome à regra'); return; }
  if (Math.abs(s - 1) > 0.0005) { toast('A soma precisa dar 100%'); return; }
  if (regrasMapa()[nome] && !cfg.regrasApp[nome]) { toast('Já existe uma regra da planilha com esse nome'); return; }
  cfg.regrasApp[nome] = p;
  await salvarCfg(); invalidarCache();
  $('r-nome').value = ''; for (const i of $('r-pcts').querySelectorAll('input')) i.value = '';
  desenharRegras(); desenharLancar();
  toast('Regra salva: ' + nome);
}

/* ---------- tela Lista (feitos no app) ---------- */
function desenharLista() {
  const box = $('lista');
  box.replaceChildren();
  if (!lanc.length) { box.append(el('p', { class: 'dica' }, 'Nada lançado ainda.')); return; }
  const ord = lanc.slice().sort((a, b) => (b.data + b.criado).localeCompare(a.data + a.criado)).slice(0, 100);
  let dia = '';
  for (const l of ord) {
    if (l.data !== dia) {
      dia = l.data;
      const d = new Date(dia + 'T12:00:00');
      box.append(el('div', { class: 'dia' }, d.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' })));
    }
    const extra = l.parcelas > 1 ? ' - ' + l.parcelas + 'x de ' + money(l.valor / l.parcelas) : '';
    const rm = el('button', { type: 'button', 'aria-label': 'Apagar' }, 'Apagar');
    rm.onclick = async () => {
      if (!(await confirmar('Apagar "' + l.desc + '" de ' + money(l.valor) + '?'))) return;
      await apagarLanc(l.id);
      lanc = lanc.filter((x) => x.id !== l.id);
      invalidarCache();
      desenharLista(); desenharLancar();
      toast('Apagado');
    };
    box.append(el('div', { class: 'item' },
      el('div', { class: 't' }, el('b', null, l.desc), el('small', null, (l.tipo === 'acerto' ? 'acerto recebido - ' : l.regra + ' - ') + l.meio + extra + (l.exportado ? ' - enviado' : ''))),
      el('div', { class: 'v' + (l.tipo === 'acerto' ? ' pos' : '') }, (l.tipo === 'acerto' ? '+' : '') + money(l.valor), el('br'), rm)));
  }
}

/* ---------- Ajustes ---------- */
function fmtInput(n) { return n == null ? '' : String(n).replace('.', ','); }
function desenharAjustes() {
  $('cfg-salario').value = fmtInput(cfg.salario);
  $('cfg-novo').value = fmtInput(cfg.gastoNovo);
  $('cfg-saldo').value = fmtInput(cfg.saldo);
  const box = $('fixos');
  box.replaceChildren();
  if (!cfg.fixos.length) box.append(el('p', { class: 'dica' }, 'Nenhum fixo ainda.'));
  cfg.fixos.forEach((f, i) => {
    const rm = el('button', { type: 'button' }, 'Remover');
    rm.onclick = async () => { cfg.fixos.splice(i, 1); await salvarCfg(); desenharAjustes(); };
    box.append(el('div', { class: 'item' }, el('div', { class: 't' }, el('b', null, f.nome)), el('div', { class: 'v' }, money(f.valor), el('br'), rm)));
  });
  const B = cfg.base;
  $('info-base').textContent = B
    ? 'Importada em ' + new Date(B.importadoEm).toLocaleString('pt-BR') + ' (' + B.nomeArquivo + '): ' + B.lanc.length + ' linhas de cartão, ' + B.contas.length + ' de contas, ' + B.parcelas.length + ' parcelamentos, ' + Object.keys(B.regras).length + ' regras.'
    : 'Nenhuma planilha importada ainda. Copie a v16 para o celular e importe aqui.';
  if (navigator.storage && navigator.storage.estimate) {
    navigator.storage.estimate().then((e) => { $('armaz').textContent = lanc.length + ' lançamentos do app. Espaço usado: ' + Math.round((e.usage || 0) / 1024) + ' KB.'; }).catch(() => {});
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
const csvq = (s) => '"' + String(s == null ? '' : s).replace(/"/g, '""') + '"';
const csvn = (n) => String(r2(n)).replace('.', ',');

async function backupJSON() {
  baixar('lancar_backup_' + stamp() + '.json', JSON.stringify({ tipo: 'lancar-backup', versao: 2, cfg, lanc }, null, 1), 'application/json');
  cfg.lastBackup = Date.now(); await salvarCfg(); desenharLancar();
  toast('Backup gerado');
}
// CSV no layout da aba Lançamentos da v16 (uma linha por parcela). Fatura fica em branco para você conferir.
async function exportarLancamentos() {
  const pendTodos = lanc.filter((l) => !l.exportado);
  if (!pendTodos.length) { toast('Nada novo para exportar'); return; }
  const pend = pendTodos.filter((l) => l.tipo !== 'acerto');
  const acs = pendTodos.filter((l) => l.tipo === 'acerto');
  if (acs.length) {
    const la = ['Conta;Data;Descrição (extrato);Tipo;Categoria;Responsável;Valor (R$);Acerto de;Observação;ID'];
    for (const l of acs.slice().sort((x, y) => x.data.localeCompare(y.data))) la.push([l.meio, l.data.split('-').reverse().join('/'), csvq(l.desc), 'Entrada', 'Acerto', csvq(l.acertoDe), csvn(l.valor), csvq(l.acertoDe), csvq('Lançado no app'), l.id].join(';'));
    baixar('lancar_acertos_para_planilha_' + stamp() + '.csv', '\ufeff' + la.join('\r\n'), 'text/csv');
  }
  const linhas = ['Banco;Cartão;Fatura;Data;Descrição;Parcela;Valor (R$);Tipo;Responsável;Situação;Observação;ID'];
  for (const l of pend.slice().sort((a, b) => a.data.localeCompare(b.data))) {
    const cr = cronograma(l);
    for (const c of cr) {
      const d = l.data.split('-').reverse().join('/');
      linhas.push([l.meio, '', '', d, csvq(l.desc), l.parcelas > 1 ? pad(c.n) + '/' + pad(l.parcelas) : '', csvn(c.valor), l.parcelas > 1 ? 'Parcelamento' : 'Compra', csvq(l.regra), 'Confirmado', csvq('Lançado no app' + (l.parcelas > 1 ? '; competência ' + c.mes : '')), l.id + (l.parcelas > 1 ? '-' + c.n : '')].join(';'));
    }
  }
  if (pend.length) baixar('lancar_para_planilha_' + stamp() + '.csv', '\ufeff' + linhas.join('\r\n'), 'text/csv');
  const t = Date.now();
  for (const l of pendTodos) { l.exportado = t; await salvarLanc(l); }
  desenharLista(); desenharLancar();
  toast(pend.length + ' lançamentos e ' + acs.length + ' acertos exportados');
}
function exportarRegras() {
  const linhas = ['Tipo;Nome;Pessoa;Percentual'];
  for (const p of cfg.extraPessoas) linhas.push(['PESSOA', csvq(p), '', ''].join(';'));
  for (const n in cfg.regrasApp) for (const p in cfg.regrasApp[n]) linhas.push(['REGRA', csvq(n), csvq(p), csvn(cfg.regrasApp[n][p] * 100)].join(';'));
  if (linhas.length === 1) { toast('Nenhuma pessoa ou regra nova'); return; }
  baixar('lancar_pessoas_regras_' + stamp() + '.csv', '\ufeff' + linhas.join('\r\n'), 'text/csv');
}
async function restaurar(f) {
  try {
    const j = JSON.parse(await lerArquivo(f));
    if (j.tipo !== 'lancar-backup') throw new Error('arquivo');
    const ids = new Set(lanc.map((l) => l.id));
    let novos = 0;
    for (const l of j.lanc || []) if (!ids.has(l.id)) { await salvarLanc(l); lanc.push(l); novos++; }
    if (j.cfg) { cfg = Object.assign(novoCfg(), cfg, j.cfg); await salvarCfg(); }
    for (const l of lanc) { if (!l.regra) l.regra = l.quem === '50/50' ? '50/50 com Aflio' : (l.quem || 'Eu'); }
    invalidarCache(); desenharTudo();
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
    await salvarCfg(); invalidarCache();
    desenharTudo();
    toast('Arquivo inicial importado');
  } catch (e) { toast('Arquivo inicial inválido'); }
}

/* ---------- importar a planilha v16 (.xlsx) ---------- */
function serialISO(n) { const d = new Date(Math.round((n - 25569) * 86400) * 1000); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); }
function toISO(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v > 30000 ? serialISO(v) : null;
  if (v instanceof Date) return v.getFullYear() + '-' + pad(v.getMonth() + 1) + '-' + pad(v.getDate());
  const s = String(v).trim();
  let m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/); if (m) return m[3] + '-' + m[2] + '-' + m[1];
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return m[0];
  return null;
}
function faturaYM(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') { const i = toISO(v); return i ? i.slice(0, 7) : null; }
  const s = norm(v);
  let m = s.match(/^([a-z]{3})[a-z]*\/(\d{2,4})$/);
  if (m) { const i = MES_ABR.indexOf(m[1]); if (i >= 0) { let a = +m[2]; if (a < 100) a += 2000; return a + '-' + pad(i + 1); } }
  m = s.match(/^(\d{4})-(\d{2})/); if (m) return m[1] + '-' + m[2];
  return null;
}
function num(v) { if (typeof v === 'number') return v; const n = parseValor(v); return isNaN(n) ? null : n; }
function aba(wb, prefixo) {
  const nome = wb.SheetNames.find((n) => norm(n).startsWith(prefixo));
  if (!nome) return null;
  return XLSX.utils.sheet_to_json(wb.Sheets[nome], { header: 1, raw: true, defval: null });
}
function colunas(linha) { const m = {}; linha.forEach((c, i) => { if (c != null) m[norm(c)] = i; }); return m; }

function lerPlanilha(wb, nomeArquivo) {
  const B = { importadoEm: Date.now(), nomeArquivo, lanc: [], contas: [], parcelas: [], pessoas: [], regras: {}, regrasOrd: [], abertura: {}, extra: {} };
  // Lançamentos (cartão)
  const L = aba(wb, 'lancamentos');
  if (!L) throw new Error('Não achei a aba Lançamentos');
  let hi = L.findIndex((r) => r && norm(r[0]) === 'banco' && norm(r[2]) === 'fatura');
  if (hi < 0) throw new Error('Cabeçalho da aba Lançamentos não encontrado');
  let c = colunas(L[hi]);
  const cv = c['valor (r$)'] != null ? c['valor (r$)'] : c['valor'];
  for (const r of L.slice(hi + 1)) {
    if (!r) continue;
    const valor = num(r[cv]);
    if (valor == null || !r[c['descricao']]) continue;
    B.lanc.push({ banco: String(r[c['banco']] || ''), cartao: r[c['cartao']], fatura: faturaYM(r[c['fatura']]), data: toISO(r[c['data']]) || '', desc: String(r[c['descricao']]), parcela: r[c['parcela']] || '', valor: r2(valor), tipo: r[c['tipo']] || '', resp: String(r[c['responsavel']] || ''), sit: r[c['situacao']] || '' });
  }
  // Contas
  const C = aba(wb, 'contas');
  if (C) {
    hi = C.findIndex((r) => r && norm(r[0]) === 'conta' && norm(r[1]) === 'data');
    if (hi >= 0) {
      c = colunas(C[hi]);
      for (const r of C.slice(hi + 1)) {
        if (!r) continue;
        const valor = num(r[c['valor (r$)']]); const data = toISO(r[c['data']]);
        if (valor == null || !data || !r[c['tipo']]) continue;
        B.contas.push({ conta: String(r[c['conta']] || ''), data, desc: String(r[c['descricao (extrato)']] || ''), tipo: String(r[c['tipo']]), cat: String(r[c['categoria']] || ''), resp: String(r[c['responsavel']] || ''), valor: r2(valor), acertoDe: r[c['acerto de']] ? String(r[c['acerto de']]) : '' });
      }
    }
  }
  // Regras
  const R = aba(wb, 'regras');
  if (R) {
    hi = R.findIndex((r) => r && norm(r[0]).startsWith('responsavel (regra)'));
    if (hi >= 0) {
      const cab = R[hi];
      const fimP = cab.findIndex((x) => norm(x) === 'soma');
      const pessoas = [];
      for (let i = 1; i < (fimP > 0 ? fimP : cab.length); i++) if (cab[i]) pessoas.push(String(cab[i]));
      B.pessoas = pessoas;
      const iTipo = cab.findIndex((x) => norm(x) === 'tipo');
      for (const r of R.slice(hi + 1)) {
        if (!r || !r[0] || typeof r[0] !== 'string') continue;
        const p = {};
        pessoas.forEach((n, i) => { const v = num(r[1 + i]); if (v > 0) p[n] = v; });
        const s = Object.values(p).reduce((a, b) => a + b, 0);
        if (s > 0) for (const k in p) p[k] = p[k] / s;
        B.regras[r[0]] = { p, tipo: iTipo >= 0 ? r[iTipo] : '' };
        B.regrasOrd.push(r[0]);
      }
    }
  }
  if (!B.pessoas.length) B.pessoas = ['Eu', 'Aflio'];
  // Parcelas
  const P = aba(wb, 'parcelas');
  if (P) {
    hi = P.findIndex((r) => r && norm(r[0]) === 'banco' && norm(r[1]) === 'descricao');
    if (hi >= 0) {
      const cab = P[hi];
      const colM = [];
      cab.forEach((x, i) => { if (typeof x === 'number' && x > 40000) colM.push([i, serialISO(x).slice(0, 7)]); });
      for (const r of P.slice(hi + 1)) {
        if (!r || typeof r[0] !== 'string' || !r[0].trim() || !r[1]) continue;
        const vp = num(r[5]);
        if (vp == null) continue;
        const meses = {};
        for (const [i, m] of colM) { const v = num(r[i]); if (v > 0) meses[m] = r2(v); }
        B.parcelas.push({ banco: r[0], desc: String(r[1]), resp: String(r[2] || ''), n: r[3], valorParc: vp, meses });
      }
    }
  }
  // Pendências 2026 (abertura)
  const D = aba(wb, 'pendencias');
  if (D) {
    hi = D.findIndex((r) => r && norm(r[0]) === 'pessoa');
    if (hi >= 0) for (const r of D.slice(hi + 1)) { if (!r || !r[0] || norm(r[0]) === 'total') break; const v = num(r[1]); if (v != null) B.abertura[String(r[0])] = r2(v); }
  }
  // Futuro (premissas)
  const F = aba(wb, 'futuro');
  if (F) {
    const achar = (txt) => { for (const r of F) { if (!r) continue; for (let i = 0; i < r.length; i++) { if (typeof r[i] === 'string' && norm(r[i]).startsWith(txt)) { for (let j = i + 1; j < r.length; j++) { const v = num(r[j]); if (typeof r[j] === 'number') return v; } } } } return null; };
    B.extra.salario = achar('salario liquido mensal');
    B.extra.gastoNovo = achar('gasto novo estimado por mes');
    B.extra.saldo = achar('saldo hoje');
    const ri = F.findIndex((r) => r && r.some((x) => typeof x === 'string' && norm(x) === 'item'));
    B.extra.fixos = [];
    if (ri >= 0) {
      const ci = F[ri].findIndex((x) => typeof x === 'string' && norm(x) === 'item');
      for (const r of F.slice(ri + 1)) { if (!r || !r[ci]) break; const v = F[ri].findIndex((x, k) => k > ci && typeof x === 'string' && norm(x).startsWith('r$')); const val = num(r[v >= 0 ? v : ci + 4]); if (val > 0) B.extra.fixos.push({ nome: String(r[ci]), valor: r2(val) }); }
    }
  }
  return B;
}
async function importarPlanilha(f) {
  if (typeof XLSX === 'undefined') { toast('Biblioteca de planilha não carregou. Abra o app com internet uma vez.'); return; }
  try {
    const buf = await f.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array' });
    const B = lerPlanilha(wb, f.name);
    const env = lanc.filter((l) => l.exportado);
    let msg = 'Importar ' + B.lanc.length + ' linhas de cartão, ' + B.contas.length + ' de contas e ' + B.parcelas.length + ' parcelamentos de "' + f.name + '"? Substitui a importação anterior.';
    if (env.length) msg += ' Os ' + env.length + ' lançamentos que você já exportou serão removidos do app (devem estar na planilha). Os não exportados ficam.';
    if (!(await confirmar(msg))) return;
    for (const l of env) await apagarLanc(l.id);
    lanc = lanc.filter((l) => !l.exportado);
    cfg.base = B;
    const x = B.extra || {};
    if (x.salario != null) cfg.salario = x.salario;
    if (x.gastoNovo != null) cfg.gastoNovo = x.gastoNovo;
    if (x.saldo != null) cfg.saldo = x.saldo;
    if (x.fixos && x.fixos.length) cfg.fixos = x.fixos;
    cfg.extraPessoas = cfg.extraPessoas.filter((p) => !B.pessoas.includes(p));
    await salvarCfg(); invalidarCache();
    ui.de = null; ui.ate = null;
    desenharTudo();
    toast('Planilha importada');
  } catch (e) { toast('Não consegui ler a planilha: ' + (e && e.message ? e.message : e)); }
}

/* ---------- navegação e eventos ---------- */
function desenharTudo() { desenharLancar(); desenharGeral(); desenharPessoas(); desenharParcelas(); desenharLista(); desenharRegras(); desenharAjustes(); }
const SUBS = ['lista', 'regras', 'ajustes'];
function ir(v) {
  for (const s of document.querySelectorAll('.view')) s.hidden = s.id !== 'v-' + v;
  const nav = SUBS.includes(v) ? 'mais' : v;
  for (const b of document.querySelectorAll('nav button')) b.classList.toggle('ativo', b.dataset.v === nav);
  if (v === 'geral') desenharGeral();
  if (v === 'pessoas') desenharPessoas();
  if (v === 'parcelas') desenharParcelas();
  if (v === 'lista') desenharLista();
  if (v === 'regras') desenharRegras();
  if (v === 'ajustes') desenharAjustes();
  window.scrollTo(0, 0);
}

async function iniciar() {
  const sp = $('parcelas');
  for (let i = 1; i <= 24; i++) sp.append(el('option', { value: String(i) }, i === 1 ? 'À vista' : i + 'x'));
  $('data').value = hojeISO();
  for (const b of document.querySelectorAll('nav button')) b.onclick = () => ir(b.dataset.v);
  for (const b of document.querySelectorAll('[data-sub]')) b.onclick = () => ir(b.dataset.sub);
  $('salvar').onclick = salvar;
  $('valor').oninput = dicaParcela;
  $('parcelas').onchange = dicaParcela;
  $('g-de').onchange = () => { ui.de = $('g-de').value; if (ui.ate < ui.de) ui.ate = ui.de; desenharGeral(); };
  $('g-ate').onchange = () => { ui.ate = $('g-ate').value; if (ui.ate < ui.de) ui.de = ui.ate; desenharGeral(); };
  $('g-tudo').onclick = () => { const m = todosMeses(); ui.de = m[0]; ui.ate = m[m.length - 1]; desenharGeral(); };
  $('g-3m').onclick = () => { ui.de = hojeYM(); ui.ate = addMes(hojeYM(), 3); desenharGeral(); };
  $('g-mes').onclick = () => { ui.de = hojeYM(); ui.ate = hojeYM(); desenharGeral(); };
  $('p-add').onclick = async () => {
    const n = $('p-nome').value.trim();
    if (!n) return;
    if (pessoasLista().some((p) => norm(p) === norm(n))) { toast('Essa pessoa já existe'); return; }
    cfg.extraPessoas.push(n); await salvarCfg(); $('p-nome').value = ''; ui.pessoa = n;
    desenharPessoas(); desenharRegras(); desenharGeral(); desenharParcelas(); toast('Pessoa cadastrada');
  };
  $('r-sug').onclick = sugerirNome;
  $('r-salvar').onclick = salvarRegra;
  $('lista-exp').onclick = exportarLancamentos;
  $('lista-exp2').onclick = exportarLancamentos;
  $('regras-exp').onclick = exportarRegras;
  $('xl-in').onchange = (e) => { if (e.target.files[0]) importarPlanilha(e.target.files[0]); e.target.value = ''; };
  $('cfg-salvar').onclick = async () => {
    const s = parseValor($('cfg-salario').value), d = parseValor($('cfg-saldo').value), n = parseValor($('cfg-novo').value);
    cfg.salario = isNaN(s) ? null : s; cfg.saldo = isNaN(d) ? null : d; cfg.gastoNovo = isNaN(n) ? null : n;
    await salvarCfg(); toast('Salvo'); desenharGeral();
  };
  $('fixo-add').onclick = async () => {
    const nome = $('fixo-nome').value.trim(), v = parseValor($('fixo-valor').value);
    if (!nome || !(v >= 0)) { toast('Informe nome e valor'); return; }
    cfg.fixos.push({ nome, valor: r2(v) }); await salvarCfg();
    $('fixo-nome').value = ''; $('fixo-valor').value = ''; desenharAjustes();
  };
  $('bk-json').onclick = backupJSON;
  $('bk-in').onchange = (e) => { if (e.target.files[0]) restaurar(e.target.files[0]); e.target.value = ''; };
  $('seed-in').onchange = (e) => { if (e.target.files[0]) importarSeed(e.target.files[0]); e.target.value = ''; };
  $('apagar-base').onclick = async () => {
    if (!(await confirmar('Apagar os dados importados da planilha? Seus lançamentos do app ficam.'))) return;
    cfg.base = null; await salvarCfg(); invalidarCache(); desenharTudo(); toast('Dados da planilha apagados');
  };
  $('apagar').onclick = async () => {
    if (!(await confirmar('Apagar TODOS os lançamentos e ajustes deste celular? Faça backup antes.'))) return;
    await limparTudo(); lanc = []; cfg = novoCfg(); invalidarCache();
    desenharTudo(); toast('Tudo apagado');
  };
  desenharTudo();
  try {
    db = await abrir();
    await carregar();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  } catch (e) { toast('Não consegui abrir o armazenamento do navegador'); }
  invalidarCache();
  ui.de = null; ui.ate = null;
  desenharTudo();
  if ('serviceWorker' in navigator) {
    const tinha = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js').catch(() => {});
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (tinha) location.reload(); });
  }
}
iniciar();
