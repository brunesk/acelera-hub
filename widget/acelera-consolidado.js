// ═══════════════════════════════════════════════════════════════
//  ACELERA HUB — Widget CONSOLIDADO (app Scriptable)
//  Lucro líquido do mês: todas as receitas menos todos os gastos.
//  Espelha numerosDoMes() / calcFinanceiro() da aba Financeiro do Hub.
//  Instalação: veja widget/README.md
// ═══════════════════════════════════════════════════════════════

const DATA_URL  = 'https://brunesk.github.io/acelera-hub/data/latest.json';
const DB        = 'https://mentorias-bruno-default-rtdb.firebaseio.com';
const PANEL_URL = 'https://brunesk.github.io/acelera-hub/';
const CACHE     = 'acelera-hub-consolidado.json';

const C = {
  bg1:    '#141726',
  bg2:    '#0c0e16',
  text:   '#f7f8fd',
  muted:  '#9aa3bd',
  amber:  '#f5a623',
  green:  '#00e87a',
  red:    '#ff4757',
  blue:   '#4a9eff',
  purple: '#a78bfa',
};

// ── Coleta ─────────────────────────────────────────────────────
const fm = FileManager.local();
const cachePath = fm.joinPath(fm.documentsDirectory(), CACHE);

// O Firebase responde 401 com corpo {"error":"Permission denied"} — que é JSON
// válido. Sem checar status e campo `error`, uma recusa vira "zero" silencioso.
async function json(url) {
  const req = new Request(url);
  req.timeoutInterval = 12;
  try {
    const data = await req.loadJSON();
    const status = (req.response && req.response.statusCode) || 200;
    if (status >= 400 || (data && data.error !== undefined)) {
      return { ok: false, motivo: status === 401 || status === 403 ? 'sem permissão' : `erro ${status}` };
    }
    return { ok: true, data: data || {} };
  } catch (e) {
    return { ok: false, motivo: 'falhou' };
  }
}

// Busca cada fonte de forma independente: a recusa de uma não pode zerar as
// outras nem virar R$ 0 na tela. `bloqueadas` guarda o que não veio.
async function coletar() {
  const rc = await json(DATA_URL);
  const cursos = rc.ok && rc.data && rc.data.kpis ? rc.data : null;

  const alvos = [
    ['slots',       `${DB}/slots.json`,                      'mentorias'],
    ['assessorias', `${DB}/assessorias.json`,                'assessorias'],
    ['config',      `${DB}/config.json`,                     'preço da mentoria'],
    ['fixos',       `${DB}/financeiro/fixos.json`,           'custos fixos'],
    ['lancamentos', `${DB}/financeiro/lancamentos.json`,     'lançamentos avulsos'],
  ];
  const res = await Promise.all(alvos.map(([, url]) => json(url)));

  const fb = {}, bloqueadas = [];
  alvos.forEach(([chave, , rotulo], i) => {
    if (res[i].ok) {
      fb[chave] = res[i].data;
    } else {
      fb[chave] = {};
      bloqueadas.push(`${rotulo} (${res[i].motivo})`);
    }
  });

  if (!cursos) {
    if (fm.fileExists(cachePath)) {
      try { return Object.assign(JSON.parse(fm.readString(cachePath)), { offline: true }); }
      catch (_) {}
    }
    return null;
  }

  const dados = Object.assign({ cursos, bloqueadas }, fb);
  fm.writeString(cachePath, JSON.stringify(dados));
  return Object.assign(dados, { offline: false });
}

// ── Cálculo (espelha numerosDoMes do index.html) ───────────────
// RECEITA = cursos + mentorias + assessorias + lançamentos de receita
// CUSTOS  = Meta Ads + custos fixos + lançamentos de despesa
// LUCRO   = receita − custos
// SaaS entra quando o pipeline publica kpis.saas; se o campo não vier,
// o widget não inventa zero — avisa que a fonte está faltando.
function consolidar(d) {
  const k = d.cursos.kpis;
  const mesKey = d.cursos.mes_key;

  // Cursos: líquido Hotmart do mês + receita externa, já pronto no pipeline.
  const cursos = Number(k.liq) || 0;

  // Assessorias: pagamentos registrados no mês.
  const assessorias = Object.values(d.assessorias || {}).reduce((s, a) => {
    const p = a && a.pagamentos && a.pagamentos[mesKey];
    return s + ((p && parseFloat(p.valor)) || 0);
  }, 0);

  // Mentorias: slots do mês já ocupados × preço configurado.
  const preco = parseFloat(d.config && d.config.preco) || 0;
  const realizadas = Object.values(d.slots || {}).filter(s =>
    s && typeof s.data === 'string' && s.data.slice(0, 7) === mesKey && !s.disponivel
  ).length;
  const mentorias = realizadas * preco;

  // Lançamentos manuais do mês, por tipo.
  const soma = tipo => Object.values(d.lancamentos || {})
    .filter(l => l && l.tipo === tipo && String(l.data || '').slice(0, 7) === mesKey)
    .reduce((s, l) => s + (parseFloat(l.valor) || 0), 0);
  const extraRec  = soma('receita');
  const extraDesp = soma('despesa');

  // Custos fixos: todos os itens cadastrados contam em todo mês.
  const itensFixos = Object.values(d.fixos || {});
  const fixos = itensFixos.reduce((s, f) => s + (parseFloat(f.valor) || 0), 0);

  // SaaS: líquido do mês, publicado por gerar_dados.py. Ausente = desconhecido.
  const temSaas = k.saas !== undefined && k.saas !== null;
  const saas    = temSaas ? (Number(k.saas) || 0) : 0;

  const meta    = Number(k.gasto_meta) || 0;
  const receita = cursos + mentorias + assessorias + extraRec + saas;
  const custos  = meta + fixos + extraDesp;
  const lucro   = receita - custos;
  const margem  = receita > 0 ? Math.round((lucro / receita) * 100) : 0;

  const bloqueadas = d.bloqueadas || [];
  const faltando = r => bloqueadas.some(b => b.startsWith(r));

  return {
    mesKey, cursos, mentorias, assessorias, extraRec, saas, temSaas, realizadas,
    bloqueadas,
    semAssess: faltando('assessorias'),
    semFixos:  faltando('custos fixos'),
    semAvulsos: faltando('lançamentos'),
    meta, fixos, extraDesp, qtdFixos: itensFixos.length,
    receita, custos, lucro, margem,
  };
}

// ── Formatação ─────────────────────────────────────────────────
const sep = i => i.replace(/\B(?=(\d{3})+(?!\d))/g, '.');

function moeda(v, { compacto = false, centavos = false } = {}) {
  const n = Number(v) || 0, sinal = n < 0 ? '-' : '', abs = Math.abs(n);
  if (compacto && abs >= 10000) {
    const mil = abs / 1000;
    return `${sinal}R$ ${mil.toFixed(mil >= 100 ? 0 : 1).replace('.', ',')} mil`;
  }
  if (!centavos) return `${sinal}R$ ${sep(Math.round(abs).toString())}`;
  const [int, dec] = abs.toFixed(2).split('.');
  return `${sinal}R$ ${sep(int)},${dec}`;
}

// ── Componentes ────────────────────────────────────────────────
function texto(pai, valor, { cor = C.text, tam = 12, peso = 'regular', opacidade = 1 } = {}) {
  const t = pai.addText(String(valor));
  t.textColor = new Color(cor);
  t.font = peso === 'bold'   ? Font.boldSystemFont(tam)
         : peso === 'medium' ? Font.mediumSystemFont(tam)
         : Font.systemFont(tam);
  t.textOpacity = opacidade;
  t.lineLimit = 1;
  t.minimumScaleFactor = 0.6;
  return t;
}

const corLucro = v => (Number(v) || 0) >= 0 ? C.green : C.red;

// Valor de uma fonte recusada nunca aparece como R$ 0.
const ouTraco = (bloqueada, valor) => bloqueada ? '—' : valor;

function fundo(w) {
  const g = new LinearGradient();
  g.colors = [new Color(C.bg1), new Color(C.bg2)];
  g.locations = [0, 1];
  w.backgroundGradient = g;
  w.url = PANEL_URL;
}

function cabecalho(w, d, c) {
  const l = w.addStack();
  l.centerAlignContent();
  texto(l, 'CONSOLIDADO', { cor: C.amber, tam: 10, peso: 'bold' });
  l.addSpacer(4);
  texto(l, d.cursos.periodo || '', { cor: C.muted, tam: 9 });
  l.addSpacer();
  if (d.offline || (d.bloqueadas || []).length) texto(l, '⚠︎', { cor: C.amber, tam: 9 });
}

// Linha de legenda: ● rótulo ......... valor
function fonte(pai, cor, rotulo, valor, { tam = 11 } = {}) {
  const l = pai.addStack();
  l.centerAlignContent();
  texto(l, '●', { cor, tam: tam - 1 });
  l.addSpacer(5);
  texto(l, rotulo, { cor: C.muted, tam });
  l.addSpacer();
  texto(l, valor, { cor: C.text, tam, peso: 'bold' });
  return l;
}

// Linha simples: rótulo ......... valor
function linhaValor(pai, rotulo, valor, cor, { tam = 11, peso = 'medium' } = {}) {
  const l = pai.addStack();
  l.centerAlignContent();
  texto(l, rotulo, { cor: C.muted, tam });
  l.addSpacer();
  texto(l, valor, { cor, tam, peso });
  return l;
}

// ── Barra empilhada das fontes ─────────────────────────────────
function barra(fatias, w, h) {
  const dc = new DrawContext();
  dc.size = new Size(w, h);
  dc.opaque = false;
  dc.respectScreenScale = true;

  const total = fatias.reduce((s, f) => s + f.valor, 0);
  const r = h / 2;

  // trilho
  dc.setFillColor(new Color(C.muted, 0.16));
  dc.fillRect(new Rect(0, 0, w, h));

  if (total <= 0) return dc.getImage();

  let x = 0;
  fatias.forEach(f => {
    if (f.valor <= 0) return;
    const largura = (f.valor / total) * w;
    dc.setFillColor(new Color(f.cor, 1));
    dc.fillRect(new Rect(x, 0, Math.max(largura - 1.5, 1), h));
    x += largura;
  });

  return dc.getImage();
}

function grafico(w, c, largura, altura) {
  const img = w.addImage(barra([
    { valor: c.cursos,      cor: C.green  },
    { valor: c.mentorias,   cor: C.blue   },
    { valor: c.assessorias, cor: C.purple },
    { valor: c.saas,        cor: C.amber  },
    { valor: c.extraRec,    cor: C.text   },
  ], largura, altura));
  img.imageSize = new Size(largura, altura);
  img.centerAlignImage();
}

// ── Layouts ────────────────────────────────────────────────────
function widgetErro() {
  const w = new ListWidget();
  fundo(w);
  w.addSpacer();
  texto(w, 'CONSOLIDADO', { cor: C.amber, tam: 11, peso: 'bold' });
  w.addSpacer(4);
  texto(w, 'Sem dados', { cor: C.text, tam: 15, peso: 'bold' });
  texto(w, 'Verifique a conexão', { cor: C.muted, tam: 10 });
  w.addSpacer();
  return w;
}

function widgetPequeno(d, c) {
  const w = new ListWidget();
  fundo(w);
  w.setPadding(12, 13, 12, 13);

  cabecalho(w, d, c);
  w.addSpacer(6);

  texto(w, 'LUCRO LÍQUIDO', { cor: C.muted, tam: 9 });
  texto(w, moeda(c.lucro, { compacto: true }), { cor: corLucro(c.lucro), tam: 22, peso: 'bold' });
  texto(w, `margem ${c.margem}%`, { cor: C.muted, tam: 9 });

  w.addSpacer(6);
  grafico(w, c, 128, 7);
  w.addSpacer(6);

  const fat = w.addStack();
  fat.centerAlignContent();
  texto(fat, 'faturou', { cor: C.muted, tam: 9 });
  fat.addSpacer();
  texto(fat, moeda(c.receita, { compacto: true }), { cor: C.text, tam: 10, peso: 'bold' });
  w.addSpacer(2);
  const cst = w.addStack();
  cst.centerAlignContent();
  texto(cst, 'gastou', { cor: C.muted, tam: 9 });
  cst.addSpacer();
  texto(cst, moeda(-c.custos, { compacto: true }), { cor: C.red, tam: 10, peso: 'bold' });

  return w;
}

function widgetMedio(d, c) {
  const w = new ListWidget();
  fundo(w);
  w.setPadding(13, 15, 13, 15);

  cabecalho(w, d, c);
  w.addSpacer(7);

  const corpo = w.addStack();
  corpo.centerAlignContent();

  const esq = corpo.addStack();
  esq.layoutVertically();
  texto(esq, 'LUCRO LÍQUIDO DO MÊS', { cor: C.muted, tam: 9 });
  texto(esq, moeda(c.lucro), { cor: corLucro(c.lucro), tam: 24, peso: 'bold' });
  esq.addSpacer(3);
  const res = esq.addStack();
  res.centerAlignContent();
  texto(res, `margem ${c.margem}% · `, { cor: C.muted, tam: 9 });
  texto(res, moeda(c.receita, { compacto: true }), { cor: C.text, tam: 9, peso: 'bold' });
  texto(res, ' − ', { cor: C.muted, tam: 9 });
  texto(res, moeda(c.custos, { compacto: true }), { cor: C.red, tam: 9, peso: 'bold' });

  corpo.addSpacer();

  const dir = corpo.addStack();
  dir.layoutVertically();
  dir.addSpacer(2);
  fonte(dir, C.green,  'Cursos',      moeda(c.cursos,      { compacto: true }));
  dir.addSpacer(4);
  fonte(dir, C.blue,   'Mentorias',   moeda(c.mentorias,   { compacto: true }));
  dir.addSpacer(4);
  fonte(dir, C.purple, 'Assessorias', ouTraco(c.semAssess, moeda(c.assessorias, { compacto: true })));
  if (c.saas > 0) {
    dir.addSpacer(4);
    fonte(dir, C.amber, 'SaaS', moeda(c.saas, { compacto: true }));
  }
  if (c.extraRec > 0) {
    dir.addSpacer(4);
    fonte(dir, C.text, 'Avulsos', moeda(c.extraRec, { compacto: true }));
  }

  w.addSpacer(9);
  grafico(w, c, 290, 8);

  return w;
}

function widgetGrande(d, c) {
  const w = new ListWidget();
  fundo(w);
  w.setPadding(16, 17, 16, 17);

  cabecalho(w, d, c);
  w.addSpacer(10);

  texto(w, 'LUCRO LÍQUIDO DO MÊS — TUDO SOMADO', { cor: C.muted, tam: 10 });
  const topo = w.addStack();
  topo.centerAlignContent();
  texto(topo, moeda(c.lucro, { centavos: true }), { cor: corLucro(c.lucro), tam: 30, peso: 'bold' });
  topo.addSpacer(8);
  texto(topo, `${c.margem}%`, { cor: corLucro(c.lucro), tam: 15, peso: 'bold', opacidade: 0.75 });

  w.addSpacer(12);
  texto(w, 'ENTROU', { cor: C.muted, tam: 9 });
  w.addSpacer(5);
  fonte(w, C.green,  'Cursos — Hotmart',            moeda(c.cursos),      { tam: 12 });
  w.addSpacer(5);
  fonte(w, C.blue,   `Mentorias (${c.realizadas})`,  moeda(c.mentorias),   { tam: 12 });
  w.addSpacer(5);
  fonte(w, C.purple, 'Assessorias de Loja',          ouTraco(c.semAssess, moeda(c.assessorias)), { tam: 12 });
  if (c.saas > 0) {
    w.addSpacer(5);
    fonte(w, C.amber, 'SaaS — assinaturas',           moeda(c.saas),        { tam: 12 });
  }
  if (c.extraRec > 0) {
    w.addSpacer(5);
    fonte(w, C.text, 'Receitas avulsas',              moeda(c.extraRec),    { tam: 12 });
  }
  w.addSpacer(6);
  grafico(w, c, 300, 7);
  w.addSpacer(5);
  linhaValor(w, 'Receita total', moeda(c.receita), C.text, { tam: 12, peso: 'bold' });

  w.addSpacer(11);
  texto(w, 'SAIU', { cor: C.muted, tam: 9 });
  w.addSpacer(5);
  linhaValor(w, 'Meta Ads', moeda(-c.meta), C.red, { tam: 12 });
  w.addSpacer(5);
  linhaValor(w, c.semFixos ? 'Custos fixos' : `Custos fixos (${c.qtdFixos})`,
             ouTraco(c.semFixos, moeda(-c.fixos)), C.red, { tam: 12 });
  if (c.extraDesp > 0) {
    w.addSpacer(5);
    linhaValor(w, 'Gastos avulsos', moeda(-c.extraDesp), C.red, { tam: 12 });
  }
  w.addSpacer(5);
  linhaValor(w, 'Custo total', moeda(-c.custos), C.red, { tam: 12, peso: 'bold' });

  w.addSpacer();
  const faltou = (d.bloqueadas || []).length > 0;
  const rodape = faltou
    ? `Fora da conta: ${d.bloqueadas.join(', ')}`
    : `Atualizado ${d.cursos.gerado_em || ''}${c.temSaas ? '' : ' · sem SaaS'}`;
  texto(w, rodape, { cor: faltou ? C.amber : C.muted, tam: 8, opacidade: 0.85 });

  return w;
}

// ── Execução ───────────────────────────────────────────────────
const dados = await coletar();

let widget;
if (!dados) {
  widget = widgetErro();
} else {
  const c = consolidar(dados);
  const familia = config.widgetFamily || 'medium';
  widget = familia === 'small' ? widgetPequeno(dados, c)
         : familia === 'large' || familia === 'extraLarge' ? widgetGrande(dados, c)
         : widgetMedio(dados, c);
}

widget.refreshAfterDate = new Date(Date.now() + 30 * 60 * 1000);

if (config.runsInWidget) Script.setWidget(widget);
else await widget.presentMedium();
Script.complete();
